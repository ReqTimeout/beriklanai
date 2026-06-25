'use client';
import { useState } from 'react';
import { useAlerts, useAlertSuppressions, useSuppressAlert, useRemoveSuppression, useAcknowledgeAlert } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AlertCircle, Bell, CheckCircle2, RefreshCw, XCircle, Clock, ArrowUp, ArrowRight, ShieldAlert, BellOff, X, Plus, Trash2 } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { useAutoRefresh } from '@/lib/use-auto-refresh';
import { ConfirmationDialog } from '@/components/admin/confirmation-dialog';

function SeverityBadge({ severity }: { severity: string }) {
  if (severity === 'critical') return (
    <Badge className="bg-red-500/15 text-red-400 border-red-500/30 gap-1.5 text-[10px]">
      <XCircle className="w-3 h-3" /> critical
    </Badge>
  );
  if (severity === 'warning') return (
    <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 gap-1.5 text-[10px]">
      <AlertCircle className="w-3 h-3" /> warning
    </Badge>
  );
  if (severity === 'info') return (
    <Badge className="bg-blue-500/15 text-blue-400 border-blue-500/30 gap-1.5 text-[10px]">
      <Bell className="w-3 h-3" /> info
    </Badge>
  );
  return (
    <Badge className="bg-zinc-500/15 text-zinc-400 border-zinc-500/30 text-[10px]">{severity}</Badge>
  );
}

function StatusBadge({ status }: { status: string }) {
  if (status === 'active') return (
    <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 text-[10px]">active</Badge>
  );
  if (status === 'resolved') return (
    <Badge className="bg-green-500/15 text-green-400 border-green-500/30 gap-1.5 text-[10px]">
      <CheckCircle2 className="w-3 h-3" /> resolved
    </Badge>
  );
  if (status === 'acknowledged') return (
    <Badge className="bg-blue-500/15 text-blue-400 border-blue-500/30 text-[10px]">acknowledged</Badge>
  );
  return (
    <Badge className="bg-zinc-500/15 text-zinc-400 border-zinc-500/30 text-[10px]">{status}</Badge>
  );
}

export default function AlertsPage() {
  const { data, isLoading, error, refetch } = useAlerts();
  const { data: suppressionData } = useAlertSuppressions();
  const suppressMutation = useSuppressAlert();
  const removeMutation = useRemoveSuppression();
  const acknowledgeMutation = useAcknowledgeAlert();

  const [showSuppressModal, setShowSuppressModal] = useState(false);
  const [suppressTarget, setSuppressTarget] = useState<any>(null);
  const [suppressHours, setSuppressHours] = useState(24);
  const [suppressReason, setSuppressReason] = useState('');

  const alerts: any[] = (data as any) || [];
  const suppressions: any[] = suppressionData?.suppressions ?? [];
  const expired: any[] = suppressionData?.expired ?? [];

  const activeSuppressions = suppressions.filter((s: any) => !s.suppressed_until || new Date(s.suppressed_until) > new Date());

  const critical = alerts.filter((a: any) => a.severity === 'critical' && a.status !== 'resolved');
  const warning = alerts.filter((a: any) => a.severity === 'warning' && a.status !== 'resolved');
  const resolved = alerts.filter((a: any) => a.status === 'resolved');
  const active = alerts.filter((a: any) => a.status !== 'resolved');

  const timestamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });

  function handleSuppress(alert: any) {
    setSuppressTarget(alert);
    setSuppressHours(24);
    setSuppressReason('');
    setShowSuppressModal(true);
  }

  async function confirmSuppress() {
    if (!suppressTarget) return;
    const until = new Date(Date.now() + suppressHours * 60 * 60 * 1000).toISOString();
    const alertKey = `${suppressTarget.event_type}_${suppressTarget.source}_${suppressTarget.client_id || 'global'}`;
    await suppressMutation.mutateAsync({
      client_id: suppressTarget.client_id || undefined,
      alert_key: alertKey,
      suppressed_until: until,
      reason: suppressReason || `Admin suppressed ${suppressTarget.event_type}`,
    });
    setShowSuppressModal(false);
    setSuppressTarget(null);
  }

  async function handleRemoveSuppression(id: number) {
    await removeMutation.mutateAsync(id);
  }

async function handleAcknowledgeAlert(id: number) {
     await acknowledgeMutation.mutateAsync(id);
   }

   async function handleDeleteAlert(id: number) {
     await acknowledgeMutation.mutateAsync(id);
   }

   const [deletingId, setDeletingId] = useState<number | null>(null);

  const { forceRefresh, isRefreshing } = useAutoRefresh({
    interval: 30000,
    onRefresh: refetch,
    immediate: false,
  });

  if (isLoading) return (
    <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin"></div>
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

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-red-500/20 to-orange-500/20">
              <Bell className="w-6 h-6 text-red-400" />
            </div>
            CNS Alerts
          </h1>
          <p className="text-sm text-zinc-500 ml-1">Alert registry: severity, dedup state, delivery state</p>
        </div>
        <Button onClick={() => refetch()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 hover:border-zinc-600/50 transition-all">
          <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-gradient-to-br from-red-500/10 to-red-500/5 border border-red-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-red-500/20">
              <XCircle className="w-4 h-4 text-red-400" />
            </div>
            <span className="text-xs text-red-400 uppercase tracking-wider font-medium">Critical</span>
          </div>
          <div className="text-3xl font-bold text-red-400">{critical.length}</div>
        </div>

        <div className="bg-gradient-to-br from-amber-500/10 to-amber-500/5 border border-amber-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-amber-500/20">
              <AlertCircle className="w-4 h-4 text-amber-400" />
            </div>
            <span className="text-xs text-amber-400 uppercase tracking-wider font-medium">Warning</span>
          </div>
          <div className="text-3xl font-bold text-amber-400">{warning.length}</div>
        </div>

        <div className="bg-gradient-to-br from-zinc-900/80 to-zinc-900/40 border border-zinc-800 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-zinc-800">
              <Bell className="w-4 h-4 text-zinc-400" />
            </div>
            <span className="text-xs text-zinc-400 uppercase tracking-wider font-medium">Total Active</span>
          </div>
          <div className="text-3xl font-bold text-white">{active.length}</div>
        </div>

        <div className="bg-gradient-to-br from-green-500/10 to-green-500/5 border border-green-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-green-500/20">
              <CheckCircle2 className="w-4 h-4 text-green-400" />
            </div>
            <span className="text-xs text-green-400 uppercase tracking-wider font-medium">Resolved</span>
          </div>
          <div className="text-3xl font-bold text-green-400">{resolved.length}</div>
        </div>
      </div>

      {/* Alert Tabs */}
      <Tabs defaultValue="active" className="Tabs">
        <TabsList className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-1">
          <TabsTrigger value="active" className="data-[state=active]:bg-red-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs">
            Active ({active.length})
          </TabsTrigger>
          <TabsTrigger value="critical" className="data-[state=active]:bg-red-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs">
            Critical ({critical.length})
          </TabsTrigger>
          <TabsTrigger value="warning" className="data-[state=active]:bg-amber-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs">
            Warning ({warning.length})
          </TabsTrigger>
          <TabsTrigger value="resolved" className="data-[state=active]:bg-green-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs">
            Resolved ({resolved.length})
          </TabsTrigger>
        </TabsList>

        {[
          { key: 'active', items: active },
          { key: 'critical', items: critical },
          { key: 'warning', items: warning },
          { key: 'resolved', items: resolved },
        ].map(({ key, items }) => (
          <TabsContent key={key} value={key} className="mt-4">
            <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
              <CardContent className="p-0">
                {items.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-zinc-500">
                    <div className="p-4 rounded-2xl bg-zinc-800/50 mb-4">
                      <CheckCircle2 className="w-8 h-8 text-green-400" />
                    </div>
                    <p className="text-sm font-medium text-white mb-1">All clear</p>
                    <p className="text-xs text-zinc-500">No {key} alerts at this time</p>
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-800/60">
                    {items.map((alert: any) => (
                      <div key={alert.id} className="flex items-center justify-between px-5 py-4 hover:bg-zinc-800/30 transition-colors">
                        <div className="flex items-start gap-4">
                          <div className={`p-2 rounded-lg ${alert.severity === 'critical' ? 'bg-red-500/15' : alert.severity === 'warning' ? 'bg-amber-500/15' : 'bg-blue-500/15'}`}>
                            {alert.severity === 'critical' ? <XCircle className="w-4 h-4 text-red-400" /> :
                             alert.severity === 'warning' ? <AlertCircle className="w-4 h-4 text-amber-400" /> :
                             <Bell className="w-4 h-4 text-blue-400" />}
                          </div>
                          <div>
                            <p className="text-sm font-medium text-white">{alert.summary}</p>
                            <p className="text-xs text-zinc-500 mt-1">{alert.event_type} · {alert.source}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            <StatusBadge status={alert.status} />
                            <p className="text-xs text-zinc-500 mt-1">
                              {alert.last_seen_at ? new Date(alert.last_seen_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}
                            </p>
                          </div>
                          <div className="flex gap-2">
                            {alert.status !== 'resolved' && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-xs h-7 px-3 text-blue-400 hover:text-white hover:bg-blue-500/10 transition-colors"
                                onClick={() => handleAcknowledgeAlert(alert.id)}
                              >
                                <CheckCircle2 className="w-3 h-3 mr-1" /> Mark Read
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-xs h-7 px-3 text-violet-400 hover:text-white hover:bg-violet-500/10 transition-colors"
onClick={() => setDeletingId(alert.id)}
                           >
                             <Trash2 className="w-3 h-3 mr-1" /> Dismiss
                           </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        ))}
      </Tabs>

      {/* Alert Recommendations */}
      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-5">
          <div className="flex items-center gap-2 mb-4">
            <ShieldAlert className="w-4 h-4 text-red-400" />
            <h3 className="text-sm font-semibold text-white">Critical Alert Actions</h3>
          </div>
          {active.filter((a: any) => a.severity === 'critical').length === 0 ? (
            <p className="text-zinc-500 text-sm flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-green-400" /> No critical alerts requiring immediate action
            </p>
          ) : (
            <div className="space-y-3">
              {active.filter((a: any) => a.severity === 'critical').slice(0, 3).map((alert: any) => (
                <div key={alert.id} className="flex items-start gap-3 p-4 rounded-lg bg-red-500/5 border border-red-500/15 hover:bg-red-500/10 transition-colors">
                  <ArrowRight className="w-4 h-4 text-red-400 mt-0.5" />
                  <div>
                    <p className="text-sm text-white">{alert.summary}</p>
                    <p className="text-xs text-zinc-500 mt-1">Source: {alert.source} · Check {alert.source} configuration</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Notification Suppression Console */}
      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <BellOff className="w-4 h-4 text-violet-400" />
              <h3 className="text-sm font-semibold text-white">Notification Suppression Console</h3>
            </div>
            {activeSuppressions.length > 0 && (
              <Badge className="bg-violet-500/15 text-violet-400 border-violet-500/30 text-[10px]">
                {activeSuppressions.length} active
              </Badge>
            )}
          </div>

          {activeSuppressions.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-zinc-500">
              <BellOff className="w-8 h-8 text-zinc-700 mb-3" />
              <p className="text-sm">No active suppressions</p>
              <p className="text-xs text-zinc-600 mt-1">Suppressed alerts will not trigger notifications</p>
            </div>
          ) : (
            <div className="space-y-2">
              {activeSuppressions.map((s: any) => (
                <div key={s.id} className="flex items-center justify-between py-3 px-4 bg-zinc-800/40 border border-zinc-800/60 rounded-xl">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-white truncate">{s.alert_key}</p>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      {s.client_id || 'global'} · {s.reason || 'No reason'}
                      {s.suppressed_until && ` · expires ${new Date(s.suppressed_until).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-xs h-7 px-3 text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors ml-3"
                    onClick={() => handleRemoveSuppression(s.id)}
                  >
                    <Trash2 className="w-3 h-3 mr-1" /> Remove
                  </Button>
                </div>
              ))}
            </div>
          )}

          {expired.length > 0 && (
            <div className="mt-4 pt-4 border-t border-zinc-800">
              <p className="text-xs text-zinc-600 mb-2">{expired.length} expired suppression{expired.length !== 1 ? 's' : ''}</p>
            </div>
          )}
        </CardContent>
      </Card>

<ConfirmationDialog
         isOpen={!!deletingId}
         title="Delete Alert"
         message="Are you sure you want to acknowledge and dismiss this alert? This action cannot be undone."
         confirmLabel="Yes, Delete"
         cancelLabel="Cancel"
         variant="danger"
         onConfirm={async () => {
           if (deletingId) {
             await handleDeleteAlert(deletingId);
             setDeletingId(null);
           }
         }}
         onCancel={() => setDeletingId(null)}
         isLoading={acknowledgeMutation.isPending}
       />

       {/* Footer */}
       <div className="flex items-center justify-center gap-2 pt-2">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
        <p className="text-[10px] text-zinc-600 px-4">Source: /api/admin/alerts · Last updated: {timestamp} · Auto-refresh: 30 sec</p>
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
      </div>

      {/* Suppress Modal */}
      {showSuppressModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 w-full max-w-md shadow-2xl animate-page-enter">
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-2">
                <BellOff className="w-4 h-4 text-violet-400" />
                <h3 className="text-base font-semibold text-white">Suppress Alert</h3>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
                onClick={() => setShowSuppressModal(false)}
              >
                <X className="w-4 h-4" />
              </Button>
            </div>

            {suppressTarget && (
              <div className="mb-5 p-3 rounded-lg bg-zinc-800/60 border border-zinc-800">
                <p className="text-sm text-white">{suppressTarget.summary}</p>
                <p className="text-xs text-zinc-500 mt-1">{suppressTarget.event_type} · {suppressTarget.source}</p>
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label className="text-xs text-zinc-400 uppercase tracking-wider font-medium mb-2 block">Suppress Duration</label>
                <div className="flex gap-2">
                  {[6, 12, 24, 48, 168].map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setSuppressHours(h)}
                      className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors ${
                        suppressHours === h
                          ? 'bg-violet-600 text-white'
                          : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700 hover:text-white'
                      }`}
                    >
                      {h < 24 ? `${h}h` : h === 24 ? '24h' : `${h / 24}d`}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs text-zinc-400 uppercase tracking-wider font-medium mb-2 block">Reason (optional)</label>
                <Input
                  value={suppressReason}
                  onChange={(e) => setSuppressReason(e.target.value)}
                  placeholder="e.g. Known issue, fixing manually"
                  className="bg-zinc-800 border-zinc-700 text-white text-sm placeholder:text-zinc-500 focus:border-violet-500 focus:ring-violet-500/20"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <Button
                  variant="outline"
                  className="flex-1 border-zinc-700 text-zinc-300 hover:bg-zinc-800 hover:border-zinc-600 transition-all"
                  onClick={() => setShowSuppressModal(false)}
                >
                  Cancel
                </Button>
                <Button
                  className="flex-1 bg-violet-600 hover:bg-violet-500 text-white transition-all"
                  onClick={confirmSuppress}
                  disabled={suppressMutation.isPending}
                >
                  {suppressMutation.isPending ? (
                    <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Suppressing...</>
                  ) : (
                    <><BellOff className="w-4 h-4 mr-2" /> Suppress</>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
