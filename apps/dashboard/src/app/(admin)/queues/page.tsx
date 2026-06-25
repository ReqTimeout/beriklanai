'use client';
import { useState } from 'react';
import { useQueues, useApproveQueueItem, useRejectQueueItem } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CheckCircle2, Clock, RefreshCw, ThumbsDown, ThumbsUp, XCircle, ArrowRight, Inbox, Cpu, Sparkles, Loader2 } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { CardSkeleton } from '@/components/admin/skeleton';
import { useAutoRefresh } from '@/lib/use-auto-refresh';
import { ConfirmationDialog } from '@/components/admin/confirmation-dialog';

function StatusBadge({ status }: { status: string }) {
  const s = String(status || '').toLowerCase();
  if (s === 'approved' || s === 'done') return (
    <Badge className="bg-green-500/15 text-green-400 border-green-500/30 gap-1.5 text-[10px]">
      <CheckCircle2 className="w-3 h-3" /> {status}
    </Badge>
  );
  if (s === 'rejected') return (
    <Badge className="bg-red-500/15 text-red-400 border-red-500/30 gap-1.5 text-[10px]">
      <XCircle className="w-3 h-3" /> {status}
    </Badge>
  );
  if (s === 'proposed' || s === 'pending') return (
    <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 gap-1.5 text-[10px]">
      <Clock className="w-3 h-3" /> {status}
    </Badge>
  );
  if (s === 'running' || s === 'executing') return (
    <Badge className="bg-blue-500/15 text-blue-400 border-blue-500/30 gap-1.5 text-[10px]">
      <Loader2 className="w-3 h-3 animate-spin" /> {status}
    </Badge>
  );
  if (s === 'dead_letter') return (
    <Badge className="bg-red-500/15 text-red-400 border-red-500/30 gap-1.5 text-[10px]">
      <XCircle className="w-3 h-3" /> dead_letter
    </Badge>
  );
  return (
    <Badge className="bg-zinc-500/15 text-zinc-400 border-zinc-500/30 text-[10px]">{status}</Badge>
  );
}

function PriorityBadge({ priority }: { priority: string }) {
  if (priority === 'high') return (
    <Badge className="bg-red-500/15 text-red-400 border-red-500/30 text-[10px]">high</Badge>
  );
  if (priority === 'medium') return (
    <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 text-[10px]">medium</Badge>
  );
  if (priority === 'low') return (
    <Badge className="bg-zinc-500/15 text-zinc-400 border-zinc-500/30 text-[10px]">low</Badge>
  );
  return null;
}

export default function QueuesPage() {
    const { data, isLoading, error, refetch } = useQueues();
    const approveMutation = useApproveQueueItem();
    const rejectMutation = useRejectQueueItem();
    const { forceRefresh, isRefreshing } = useAutoRefresh({
      interval: 30000,
      onRefresh: refetch,
      immediate: false,
    });

    const [confirmingId, setConfirmingId] = useState<string | null>(null);
    const [confirmAction, setConfirmAction] = useState<'approve' | 'reject' | null>(null);

if (isLoading) return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />
      <div className="flex items-center justify-between">
        <CardSkeleton className="h-8 w-32" />
        <CardSkeleton className="h-9 w-24" />
      </div>
      <CardSkeleton className="h-96" />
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

  const queues = data?.queues ?? { brain: [], human: [], worker: [] };
  const humanQueue: any[] = (queues.human ?? []).filter((i: any) => i);
  const brainQueue: any[] = (queues.brain ?? []).filter((i: any) => i);
  const workerQueue: any[] = (queues.worker ?? []).filter((i: any) => i);

  const proposed = humanQueue.filter((i: any) => i.status === 'proposed' || i.status === 'pending');
  const approved = humanQueue.filter((i: any) => i.status === 'approved' || i.status === 'running');
  const rejected = humanQueue.filter((i: any) => i.status === 'rejected' || i.status === 'dead_letter');

  function formatDate(dateStr: string | null): string {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

function handleApprove(id: string) {
     setConfirmingId(id);
     setConfirmAction('approve');
   }

   function handleReject(id: string) {
     setConfirmingId(id);
     setConfirmAction('reject');
   }

   function executeAction() {
     if (!confirmingId || !confirmAction) return;
     if (confirmAction === 'approve') {
       approveMutation.mutate(confirmingId, { onSuccess: () => refetch() });
     } else {
       rejectMutation.mutate(confirmingId, { onSuccess: () => refetch() });
     }
     setConfirmingId(null);
     setConfirmAction(null);
   }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-amber-500/20 to-orange-500/20">
              <Inbox className="w-6 h-6 text-amber-400" />
            </div>
            Approval Queue
          </h1>
          <p className="text-sm text-zinc-500 ml-1">strategy_action_queue with state transitions</p>
        </div>
<Button onClick={() => forceRefresh()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 hover:border-zinc-600/50 transition-all">
             <RefreshCw className={`w-4 h-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} /> Refresh
           </Button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-gradient-to-br from-amber-500/10 to-amber-500/5 border border-amber-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-amber-500/20">
              <Clock className="w-4 h-4 text-amber-400" />
            </div>
            <span className="text-xs text-amber-400 uppercase tracking-wider font-medium">Proposed</span>
          </div>
          <div className="text-3xl font-bold text-amber-400">{proposed.length}</div>
        </div>

        <div className="bg-gradient-to-br from-blue-500/10 to-blue-500/5 border border-blue-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-blue-500/20">
              <CheckCircle2 className="w-4 h-4 text-blue-400" />
            </div>
            <span className="text-xs text-blue-400 uppercase tracking-wider font-medium">Approved</span>
          </div>
          <div className="text-3xl font-bold text-blue-400">{approved.length}</div>
        </div>

        <div className="bg-gradient-to-br from-red-500/10 to-red-500/5 border border-red-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-red-500/20">
              <XCircle className="w-4 h-4 text-red-400" />
            </div>
            <span className="text-xs text-red-400 uppercase tracking-wider font-medium">Rejected</span>
          </div>
          <div className="text-3xl font-bold text-red-400">{rejected.length}</div>
        </div>

        <div className="bg-gradient-to-br from-violet-500/10 to-violet-500/5 border border-violet-500/20 rounded-xl p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 rounded-lg bg-violet-500/20">
              <Sparkles className="w-4 h-4 text-violet-400" />
            </div>
            <span className="text-xs text-violet-400 uppercase tracking-wider font-medium">Brain AI</span>
          </div>
          <div className="text-3xl font-bold text-violet-400">{brainQueue.length}</div>
        </div>
      </div>

      {/* Queue Tabs */}
      <Tabs defaultValue="proposed" className="Tabs">
        <TabsList className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-1">
          <TabsTrigger value="proposed" className="data-[state=active]:bg-amber-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs">
            Proposed ({proposed.length})
          </TabsTrigger>
          <TabsTrigger value="approved" className="data-[state=active]:bg-blue-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs">
            Approved ({approved.length})
          </TabsTrigger>
          <TabsTrigger value="rejected" className="data-[state=active]:bg-red-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs">
            Rejected ({rejected.length})
          </TabsTrigger>
          <TabsTrigger value="brain" className="data-[state=active]:bg-violet-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs">
            Brain AI ({brainQueue.length})
          </TabsTrigger>
          <TabsTrigger value="all" className="data-[state=active]:bg-zinc-600 data-[state=active]:text-white rounded-lg text-zinc-400 text-xs">
            All ({humanQueue.length})
          </TabsTrigger>
        </TabsList>

        {[
          { key: 'proposed', items: proposed },
          { key: 'approved', items: approved },
          { key: 'rejected', items: rejected },
          { key: 'brain', items: brainQueue },
          { key: 'all', items: humanQueue },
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
                    <p className="text-xs text-zinc-500">No {key} items in queue</p>
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-800/60">
                    {items.map((item: any) => (
                      <div key={item.id} className="flex items-center justify-between px-5 py-4 hover:bg-zinc-800/30 transition-colors">
                        <div className="flex items-start gap-4">
                          <div className="mt-0.5">
                            <PriorityBadge priority={item.priority} />
                          </div>
                          <div>
                            <p className="text-sm font-medium text-white line-clamp-1">{item.recommendation || item.action || item.description || 'No description'}</p>
                            <div className="flex items-center gap-2 mt-1.5 text-xs text-zinc-500">
                              <Badge variant="secondary" className="bg-zinc-800/60 text-zinc-300 border-0 text-[10px]">{item.division || 'general'}</Badge>
                              <span>·</span>
                              <span>{item.client_name || 'System'}</span>
                              <span>·</span>
                              <span>{formatDate(item.created_at)}</span>
                            </div>
                            {item.action_area && <p className="text-xs text-zinc-600 mt-1">Area: {item.action_area}</p>}
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <StatusBadge status={item.status} />
                          {item.status === 'proposed' || item.status === 'pending' ? (
                            <div className="flex gap-2">
                              <Button
                                size="sm" variant="ghost"
                                className="text-xs h-8 px-3 text-green-400 hover:text-green-300 hover:bg-green-500/10 border border-green-500/20 transition-colors"
                                onClick={() => handleApprove(item.id)}
                                disabled={approveMutation.isPending}
                              >
                                <ThumbsUp className="w-3 h-3 mr-1" /> Approve
                              </Button>
                              <Button
                                size="sm" variant="ghost"
                                className="text-xs h-8 px-3 text-red-400 hover:text-red-300 hover:bg-red-500/10 border border-red-500/20 transition-colors"
                                onClick={() => handleReject(item.id)}
                                disabled={rejectMutation.isPending}
                              >
                                <ThumbsDown className="w-3 h-3 mr-1" /> Reject
                              </Button>
                            </div>
                          ) : (
                            <span className="text-xs text-zinc-600">—</span>
                          )}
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

      {/* State Transition Flow */}
       <ConfirmationDialog
         isOpen={!!confirmingId && !!confirmAction}
         title={confirmAction === 'approve' ? 'Approve Queue Item' : 'Reject Queue Item'}
         message={`Are you sure you want to ${confirmAction} this strategy action? This will trigger the next stage in the workflow.`}
         confirmLabel={confirmAction === 'approve' ? 'Yes, Approve' : 'Yes, Reject'}
         cancelLabel="Cancel"
         variant={confirmAction === 'reject' ? 'danger' : 'warning'}
         onConfirm={executeAction}
         onCancel={() => { setConfirmingId(null); setConfirmAction(null); }}
         isLoading={approveMutation.isPending || rejectMutation.isPending}
       />
      <Card className="bg-zinc-900/60 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-5">
          <h3 className="text-sm font-semibold text-white mb-4 flex items-center gap-2">
            <Cpu className="w-4 h-4 text-violet-400" />
            State Transition Flow
          </h3>
          <div className="flex items-center gap-3 text-xs flex-wrap">
            <span className="px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-400 border border-amber-500/30">proposed</span>
            <ArrowRight className="w-4 h-4 text-zinc-600" />
            <span className="px-3 py-1.5 rounded-lg bg-blue-500/15 text-blue-400 border border-blue-500/30">approved</span>
            <ArrowRight className="w-4 h-4 text-zinc-600" />
            <span className="px-3 py-1.5 rounded-lg bg-blue-500/15 text-blue-400 border border-blue-500/30">running</span>
            <ArrowRight className="w-4 h-4 text-zinc-600" />
            <span className="px-3 py-1.5 rounded-lg bg-green-500/15 text-green-400 border border-green-500/30">done</span>
            <span className="text-zinc-600 mx-2">OR</span>
            <span className="px-3 py-1.5 rounded-lg bg-red-500/15 text-red-400 border border-red-500/30">dead_letter</span>
          </div>
        </CardContent>
      </Card>

      {/* Footer */}
      <div className="flex items-center justify-center gap-2 pt-2">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
        <p className="text-[10px] text-zinc-600 px-4">Source: /api/admin/comprehensive → queues · Auto-refresh: 1 min</p>
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-zinc-800 to-transparent"></div>
      </div>
    </div>
  );
}
