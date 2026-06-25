"use client";

import { useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Brain, Zap, ShieldCheck, AlertOctagon, RefreshCw, Check, X, Loader2 } from "lucide-react";
import { StatCard } from "@/components/layout/stat-card";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  topBrainAreas,
  relativeTime,
  approveQueueItem,
  rejectQueueItem,
} from "@/lib/api/admin";
import type { BrainQueueResponse, BrainQueueItem } from "@/lib/api/types";

const RISK_TONE: Record<string, "destructive" | "warning" | "success" | "secondary"> = {
  critical: "destructive",
  high: "destructive",
  medium: "warning",
  low: "success",
  LOW: "success",
  MEDIUM: "warning",
  HIGH: "destructive",
  CRITICAL: "destructive",
};

const PRIORITY_TONE: Record<string, "destructive" | "warning" | "success" | "secondary"> = {
  critical: "destructive",
  high: "warning",
  medium: "warning",
  low: "secondary",
};

export interface BrainTabProps {
  data: BrainQueueResponse | null;
}

export function BrainTab({ data }: BrainTabProps) {
  const router = useRouter();
  const items = data?.items || [];
  const stats = data?.stats;
  const areas = topBrainAreas(items, 8);
  const autoEligible = items.filter((i) => i.auto_approve_eligible);
  const pending = items.filter((i) => i.approval_status === "pending");

  // Per-row busy + feedback
  const [busyItems, setBusyItems] = useState<Set<string>>(new Set());
  const [feedback, setFeedback] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});

  const setBusy = useCallback((id: string | number, busy: boolean) => {
    setBusyItems((prev) => {
      const next = new Set(prev);
      const key = String(id);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const setFeedbackFor = useCallback(
    (id: string | number, ok: boolean, message: string) => {
      setFeedback((prev) => ({
        ...prev,
        [String(id)]: { ok, message },
      }));
    },
    [],
  );

  const handleApprove = useCallback(
    async (id: number | string) => {
      setBusy(id, true);
      setFeedbackFor(id, true, "Approving…");
      try {
        const r = await approveQueueItem(id);
        if (r.ok) {
          setFeedbackFor(id, true, "Approved. Akan diproses queue-processor.");
        } else {
          setFeedbackFor(id, false, r.error || "Approve failed.");
        }
        router.refresh();
      } catch (err) {
        setFeedbackFor(
          id,
          false,
          err instanceof Error ? err.message : "unknown error",
        );
      } finally {
        setBusy(id, false);
      }
    },
    [router, setBusy, setFeedbackFor],
  );

  const handleReject = useCallback(
    async (id: number | string) => {
      setBusy(id, true);
      setFeedbackFor(id, true, "Rejecting…");
      try {
        const r = await rejectQueueItem(id);
        if (r.ok) {
          setFeedbackFor(id, true, "Rejected. Item ditandai rejected.");
        } else {
          setFeedbackFor(id, false, r.error || "Reject failed.");
        }
        router.refresh();
      } catch (err) {
        setFeedbackFor(
          id,
          false,
          err instanceof Error ? err.message : "unknown error",
        );
      } finally {
        setBusy(id, false);
      }
    },
    [router, setBusy, setFeedbackFor],
  );

  return (
    <div className="space-y-4">
      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
        <StatCard
          title="Total items"
          value={stats?.total ?? items.length}
          icon={Brain}
          description={`${pending.length} pending approval`}
        />
        <StatCard
          title="Critical"
          value={stats?.critical ?? 0}
          icon={AlertOctagon}
          description={`${stats?.high ?? 0} high`}
        />
        <StatCard
          title="Auto-eligible"
          value={stats?.auto_eligible ?? autoEligible.length}
          icon={Zap}
          description="low-risk, can run unattended"
        />
        <StatCard
          title="Avg age"
          value={items.length > 0 ? `${Math.round(items.reduce((s, i) => s + (i.age_hours ?? 0), 0) / items.length)}h` : "0h"}
          icon={ShieldCheck}
          description={`oldest ${items.reduce((m, i) => Math.max(m, i.age_hours ?? 0), 0)}h`}
        />
      </div>

      {/* Top action areas */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Top action areas</CardTitle>
          <CardDescription>
            Grouped by action_area, sorted by item count
          </CardDescription>
        </CardHeader>
        <CardContent>
          {areas.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              No items in brain queue
            </p>
          ) : (
            <div className="space-y-2">
              {areas.map((a) => (
                <div
                  key={a.action_area}
                  className="flex items-center justify-between rounded-md border bg-card/50 px-3 py-2 text-sm"
                >
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={RISK_TONE[a.risk] || "secondary"}
                      className="h-1.5 w-1.5 rounded-full p-0"
                    />
                    <span className="font-mono text-xs">{a.action_area}</span>
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    <span className="text-muted-foreground tabular-nums">
                      {a.autoEligible} auto / {a.count} total
                    </span>
                    <span className="w-6 text-right font-semibold tabular-nums">
                      {a.count}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Items list */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">All items ({items.length})</CardTitle>
          <CardDescription>
            Each item is an AI-generated strategy recommendation awaiting routing.
            Use Approve to dispatch, Reject to discard.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              No items in brain queue
            </p>
          ) : (
            <div className="space-y-2">
              {items.slice(0, 30).map((it) => (
                <BrainItemRow
                  key={it.id}
                  item={it}
                  busy={busyItems.has(String(it.id))}
                  feedback={feedback[String(it.id)]}
                  onApprove={handleApprove}
                  onReject={handleReject}
                />
              ))}
              {items.length > 30 && (
                <p className="pt-2 text-center text-xs text-muted-foreground">
                  + {items.length - 30} more items
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function BrainItemRow({
  item,
  busy,
  feedback,
  onApprove,
  onReject,
}: {
  item: BrainQueueItem;
  busy: boolean;
  feedback?: { ok: boolean; message: string };
  onApprove: (id: number | string) => void;
  onReject: (id: number | string) => void;
}) {
  const risk = String(item.risk_level || "low").toLowerCase();
  const prio = String(item.priority || "low").toLowerCase();
  return (
    <div className="rounded-md border bg-card/50 px-3 py-2 transition-colors hover:bg-accent">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs text-muted-foreground">
              #{item.id}
            </span>
            <Badge variant="outline" className="text-xs">
              {item.action_area || "—"}
            </Badge>
            {item.client_name ? (
              <span className="text-xs font-medium">{item.client_name}</span>
            ) : (
              <span className="text-xs text-muted-foreground">
                {item.client_id || "no client"}
              </span>
            )}
            <Badge
              variant={RISK_TONE[item.risk_level || ""] || "secondary"}
              className="text-xs"
            >
              {String(item.risk_level || "low").toLowerCase()}
            </Badge>
            <Badge
              variant={PRIORITY_TONE[prio] || "secondary"}
              className="text-xs"
            >
              {prio}
            </Badge>
            {item.auto_approve_eligible ? (
              <Badge variant="success" className="text-xs">
                auto
              </Badge>
            ) : null}
            {item.delegated_worker ? (
              <span className="text-xs text-muted-foreground">
                → {item.delegated_worker}
              </span>
            ) : null}
          </div>
          <p className="mt-1 line-clamp-2 text-xs">
            {stripJsonWrapper(item.recommendation)}
          </p>
          {item.expected_outcome ? (
            <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
              → {item.expected_outcome}
            </p>
          ) : null}
          {feedback && (
            <p
              className={`mt-1 text-xs ${feedback.ok ? "text-green-500" : "text-destructive/80"}`}
            >
              {feedback.message}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="default"
              disabled={busy}
              onClick={() => onApprove(item.id)}
              className="h-6 px-2 text-xs gap-1"
              title="Approve & dispatch to queue-processor"
            >
              {busy ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <Check className="size-3" />
              )}
              Approve
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => onReject(item.id)}
              className="h-6 px-2 text-xs gap-1"
              title="Reject & mark as rejected"
            >
              {busy ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <X className="size-3" />
              )}
              Reject
            </Button>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {item.age_hours ?? 0}h
          </p>
          <p className="text-xs text-muted-foreground">
            {item.created_at ? relativeTime(item.created_at) : ""}
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * Some recommendations are JSON-serialized playbook payloads.
 * Extract a human-readable summary if so.
 */
function stripJsonWrapper(s: string | undefined): string {
  if (!s) return "(no recommendation)";
  const trimmed = s.trim();
  if (!trimmed.startsWith("{")) return trimmed;
  try {
    const obj = JSON.parse(trimmed);
    if (obj && typeof obj === "object") {
      const name = obj.name || obj.title || obj.label;
      const desc = obj.description || obj.summary;
      if (name && desc) return `${name} — ${desc}`;
      if (name) return String(name);
      if (desc) return String(desc);
    }
  } catch {
    // not JSON, return as-is
  }
  return trimmed.length > 200 ? `${trimmed.slice(0, 200)}…` : trimmed;
}
