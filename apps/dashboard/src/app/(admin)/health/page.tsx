'use client';
import { useState, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  CheckCircle2, AlertCircle, XCircle, RefreshCw, Clock,
  Play, Server, Zap, Activity, Bell, Cpu, Database, Globe
} from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { useAdminDashboard } from '@/lib/api';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

function StatusBadge({ status }: { status: string }) {
  if (status === 'ok' || status === 'healthy' || status === 'running') return (
    <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 gap-1 text-xs">
      <span className="relative flex h-1.5 w-1.5"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span><span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"></span></span>
      {status}
    </Badge>
  );
  if (status === 'stale' || status === 'warning') return (
    <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 gap-1 text-xs">
      <AlertCircle className="w-3 h-3" /> {status}
    </Badge>
  );
  if (status === 'error' || status === 'failed' || status === 'critical') return (
    <Badge className="bg-red-500/15 text-red-400 border-red-500/30 gap-1 text-xs">
      <XCircle className="w-3 h-3" /> {status}
    </Badge>
  );
  return <Badge className="bg-zinc-500/15 text-zinc-400 border-zinc-500/30 text-xs">{status || 'unknown'}</Badge>;
}

function HealthBar({ value }: { value: number }) {
  const color = value >= 80 ? 'bg-emerald-500' : value >= 50 ? 'bg-amber-500' : 'bg-red-500';
  return (
    <div className="h-1.5 bg-zinc-700 rounded-full mt-2 overflow-hidden">
      <div className={`h-full rounded-full ${color}`} style={{ width: `${value}%` }} />
    </div>
  );
}

export default function HealthPage() {
  const { data, isLoading, error, refetch } = useAdminDashboard();
  const { forceRefresh, isRefreshing } = useAutoRefresh({ interval: 30000, onRefresh: refetch, immediate: false });
  const [runningCron, setRunningCron] = useState(false);

  const runAllCrons = useCallback(async () => {
    setRunningCron(true);
    try {
      const token = localStorage.getItem('auth_access_key') || '';
      await fetch('/api/admin/cron/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token },
        body: JSON.stringify({ action: 'run-all' }),
      });
      refetch();
    } catch {}
    setRunningCron(false);
  }, [refetch]);

  if (isLoading) return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    </div>
  );

  if (error) return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />
      <div className="p-6 text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl">
        Error loading health data: {String(error.message)}
      </div>
    </div>
  );

  const workers = data?.workers || [];
  const cronJobs = data?.cronJobs || [];
  const totalWorkers = workers.length;
  const failingWorkers = workers.filter((w: any) => w.redLine || w.consecutiveFailures > 0).length;
  const healthyWorkers = totalWorkers - failingWorkers;
  const overallHealth = totalWorkers > 0 ? Math.round((healthyWorkers / totalWorkers) * 100) : 0;
  const openAlerts = data?.open_alerts || 0;
  const criticalAlerts = data?.critical_alerts || 0;
  const activeClients = data?.active_clients || 0;
  const totalClients = data?.total_clients || 0;
  const pendingQueue = data?.queues?.brain?.count || 0;
  const humanQueue = data?.queues?.human?.count || 0;
  const lastUpdated = data?.generatedAt
    ? new Date(data.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' })
    : null;

  return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">System Health</h1>
          <p className="text-xs text-zinc-500 mt-1">
            {lastUpdated ? 'Updated ' + lastUpdated : 'Real-time system status'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={runAllCrons}
            disabled={runningCron}
            className="bg-emerald-600 hover:bg-emerald-700 text-white"
          >
            {runningCron ? (
              <span className="flex items-center gap-2"><RefreshCw className="w-4 h-4 animate-spin" />Running...</span>
            ) : (
              <span className="flex items-center gap-2"><Play className="w-4 h-4" />Run All Crons</span>
            )}
          </Button>
          <Button
            onClick={forceRefresh}
            disabled={isRefreshing}
            variant="outline"
            className="border-zinc-700 text-zinc-300 hover:bg-zinc-800"
          >
            <RefreshCw className={'w-4 h-4' + (isRefreshing ? ' animate-spin' : '')} />
          </Button>
        </div>
      </div>

      {/* Top KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="bg-zinc-900/60 border-zinc-800/60 p-4">
          <div className="flex items-center gap-2 mb-2">
            <Activity className="w-4 h-4 text-emerald-400" />
            <span className="text-xs text-zinc-400 uppercase font-medium">Overall Health</span>
          </div>
          <div className="text-3xl font-bold font-mono text-white">{overallHealth}%</div>
          <HealthBar value={overallHealth} />
        </Card>
        <Card className="bg-zinc-900/60 border-zinc-800/60 p-4">
          <div className="flex items-center gap-2 mb-2">
            <Server className="w-4 h-4 text-blue-400" />
            <span className="text-xs text-zinc-400 uppercase font-medium">Workers</span>
          </div>
          <div className="text-3xl font-bold font-mono text-white">{healthyWorkers}/{totalWorkers}</div>
          <div className="text-xs text-zinc-500 mt-1">{failingWorkers} failing</div>
        </Card>
        <Card className="bg-zinc-900/60 border-zinc-800/60 p-4">
          <div className="flex items-center gap-2 mb-2">
            <Bell className="w-4 h-4 text-amber-400" />
            <span className="text-xs text-zinc-400 uppercase font-medium">Open Alerts</span>
          </div>
          <div className="text-3xl font-bold font-mono text-white">{openAlerts}</div>
          <div className="text-xs text-zinc-500 mt-1">{criticalAlerts} critical</div>
        </Card>
        <Card className="bg-zinc-900/60 border-zinc-800/60 p-4">
          <div className="flex items-center gap-2 mb-2">
            <Globe className="w-4 h-4 text-violet-400" />
            <span className="text-xs text-zinc-400 uppercase font-medium">Active Clients</span>
          </div>
          <div className="text-3xl font-bold font-mono text-white">{activeClients}/{totalClients}</div>
          <div className="text-xs text-zinc-500 mt-1">{pendingQueue + humanQueue} queue items</div>
        </Card>
      </div>

      <Tabs defaultValue="workers" className="space-y-4">
        <TabsList className="bg-zinc-900/60 border border-zinc-800/60">
          <TabsTrigger value="workers">Workers</TabsTrigger>
          <TabsTrigger value="cron">Cron Jobs</TabsTrigger>
          <TabsTrigger value="alerts">Alerts</TabsTrigger>
        </TabsList>

        <TabsContent value="workers">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {workers.map((worker: any, idx: number) => (
              <Card key={idx} className="bg-zinc-900/60 border-zinc-800/60">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-sm font-medium text-zinc-200">{worker.workerName || worker.worker_key}</span>
                      <div className="text-xs text-zinc-500 mt-0.5">
                        Last run: {worker.lastRun ? new Date(worker.lastRun).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '—'}
                      </div>
                      {worker.errorMessage && (
                        <div className="text-xs text-red-400 mt-1 truncate">{worker.errorMessage}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {worker.consecutiveFailures > 0 && (
                        <span className="text-xs text-red-400 font-mono">{worker.consecutiveFailures}x failed</span>
                      )}
                      <StatusBadge status={worker.redLine ? 'error' : worker.status === 'success' ? 'ok' : (worker.status || 'unknown')} />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
            {workers.length === 0 && (
              <div className="col-span-2 p-8 text-center text-zinc-500">No worker data available. Run some crons to populate.</div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="cron">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {cronJobs.map((job: any, idx: number) => (
              <Card key={idx} className="bg-zinc-900/60 border-zinc-800/60">
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-sm font-medium text-zinc-200">{job.name}</span>
                      <div className="text-xs text-zinc-500 mt-0.5">
                        {job.enabled === false ? 'Disabled' : job.nextRunAtMs ? 'Next: ' + new Date(job.nextRunAtMs).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : 'No schedule'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {job.lastStatus === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                      {job.lastStatus === 'error' && <XCircle className="w-4 h-4 text-red-400" />}
                      {job.enabled === false
                        ? <Badge className="bg-zinc-500/15 text-zinc-400 border-zinc-500/30 text-xs">disabled</Badge>
                        : <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-xs">active</Badge>
                      }
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
            {cronJobs.length === 0 && (
              <div className="col-span-2 p-8 text-center text-zinc-500">No cron job data available.</div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="alerts">
          <div className="space-y-2">
            {(data?.recent_alerts || []).slice(0, 20).map((alert: any, idx: number) => (
              <Card key={idx} className={'bg-zinc-900/60 border-zinc-800/60 ' + (alert.level === 'critical' ? 'border-red-500/30' : alert.level === 'warning' ? 'border-amber-500/30' : '')}>
                <CardContent className="p-3 flex items-center gap-3">
                  {alert.level === 'critical' && <XCircle className="w-4 h-4 text-red-400 flex-shrink-0" />}
                  {alert.level === 'warning' && <AlertCircle className="w-4 h-4 text-amber-400 flex-shrink-0" />}
                  {(alert.level === 'info' || !alert.level) && <Bell className="w-4 h-4 text-blue-400 flex-shrink-0" />}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-zinc-200 truncate">{alert.message || alert.title || 'Alert'}</div>
                    <div className="text-xs text-zinc-500 mt-0.5">
                      {(alert.client_name || 'System')} · {alert.created_at ? new Date(alert.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '—'}
                    </div>
                  </div>
                  <Badge className={'text-xs ' + (alert.level === 'critical' ? 'bg-red-500/15 text-red-400 border-red-500/30' : alert.level === 'warning' ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' : 'bg-blue-500/15 text-blue-400 border-blue-500/30')}>
                    {alert.level || 'info'}
                  </Badge>
                </CardContent>
              </Card>
            ))}
            {(!data?.recent_alerts || data.recent_alerts.length === 0) && (
              <div className="p-8 text-center text-zinc-500">No active alerts. System is healthy. ✅</div>
            )}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}