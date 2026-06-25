'use client';
import { useState } from 'react';
import { useAdminDashboard, useLpAuditSummary, useLpAuditRun } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, Globe, AlertTriangle, CheckCircle2, Zap, Play } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function LpAuditPage() {
  const { data: dashData, isLoading: dashLoading, refetch } = useAdminDashboard();
  const { data: summary, isLoading: summaryLoading } = useLpAuditSummary();
  const runMutation = useLpAuditRun();
  const [running, setRunning] = useState(false);
  const { forceRefresh, isRefreshing } = useAutoRefresh({
    interval: 60000,
    onRefresh: refetch,
    immediate: false,
  });

  if (dashLoading || summaryLoading) return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-2 border-orange-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    </div>
  );

  const clients: any[] = dashData?.clients ?? [];
  const auditClients = summary?.clients ?? [];
  const timestamp = dashData?.generatedAt ? new Date(dashData.generatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) : '—';

  async function handleRunAudit(clientId: string) {
    setRunning(true);
    try {
      await runMutation.mutateAsync({ client_id: clientId });
      refetch();
    } catch (e) {
      console.error(e);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-orange-500/20 to-amber-500/20">
              <Globe className="w-6 h-6 text-orange-400" />
            </div>
            LP Audit
          </h1>
          <p className="text-sm text-zinc-500 ml-1">Landing page quality audit + conversion analysis</p>
        </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
           <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
         </Button>
      </div>

      {/* Info Banner */}
      <Card className="bg-orange-500/5 border-orange-500/20 rounded-xl overflow-hidden">
        <CardContent className="p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-orange-400 mt-0.5 flex-shrink-0" />
          <div>
            <p className="text-white text-sm font-medium">LP Audit System</p>
            <p className="text-zinc-400 text-xs mt-0.5">
              Audits client landing pages for conversion optimization opportunities.
              Results feed into strategy pipeline.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Audited', value: auditClients.length || 0, color: 'text-green-400' },
          { label: 'Clients', value: clients.length, color: 'text-white' },
          { label: 'Score Avg', value: summary?.avgScore ? `${Math.round(summary.avgScore)}%` : '—', color: 'text-orange-400' },
          { label: 'Issues Found', value: summary?.issuesCount ?? 0, color: 'text-amber-400' },
        ].map((s) => (
          <Card key={s.label} className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
            <CardContent className="p-4 text-center">
              <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
              <p className="text-xs text-zinc-500 mt-1">{s.label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Client List */}
      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-5">
          <h3 className="text-white font-semibold mb-4 flex items-center gap-2">
            <Globe className="w-4 h-4 text-orange-400" /> Client Landing Pages
          </h3>
          <div className="space-y-2">
            {clients.map((c: any) => {
              const audit = auditClients.find((a: any) => a.client_id === (c.client_id || c.id));
              return (
                <div key={c.client_id || c.id} className="flex items-center justify-between py-3 px-4 bg-zinc-800/40 border border-zinc-800/60 rounded-xl">
                  <div className="flex items-center gap-3">
                    {audit ? (
                      <CheckCircle2 className="w-4 h-4 text-green-400" />
                    ) : (
                      <div className="w-4 h-4 rounded-full border border-zinc-600" />
                    )}
                    <div>
                      <p className="text-sm font-medium text-white">{c.nama || c.client_name}</p>
                      <p className="text-xs text-zinc-500">{c.domain}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {audit ? (
                      <Badge className="bg-green-500/15 text-green-400 border-green-500/30 border text-[10px]">
                        Score: {audit.score}%
                      </Badge>
                    ) : (
                      <Badge className="bg-zinc-700/50 text-zinc-400 border-zinc-600 border text-[10px]">Not audited</Badge>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-orange-500/30 text-orange-400 hover:bg-orange-500/10 text-xs h-7"
                      onClick={() => handleRunAudit(c.client_id || c.id)}
                      disabled={running}
                    >
                      {running ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3 mr-1" />} Audit
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-zinc-600 text-center">
        Source: /api/admin/lp-audit/summary · Last updated: {timestamp}
      </p>
    </div>
  );
}