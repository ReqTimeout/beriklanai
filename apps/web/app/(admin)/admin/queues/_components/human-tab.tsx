"use client";

import { useState, useCallback, useMemo, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  User,
  FileText,
  Bell,
  AlertOctagon,
  RefreshCw,
  Check,
  X,
  Filter,
  ChevronDown,
  Loader2,
} from "lucide-react";
import { StatCard } from "@/components/layout/stat-card";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { relativeTime, approveQueueItem, rejectQueueItem, bulkQueueAction } from "@/lib/api/admin";
import type { HumanQueueResponse, HumanQueueItem, HumanQueueSystemAlert } from "@/lib/api/types";

const PRIORITY_TONE: Record<string, "destructive" | "warning" | "secondary" | "success"> = {
  critical: "destructive",
  warning: "warning",
  info: "secondary",
  low: "secondary",
  open: "destructive",
};

const AGE_TONE: Record<string, "emerald" | "amber" | "red" | "rose"> = {
  fresh: "emerald",
  ok: "amber",
  stale: "red",
  critical: "rose",
};

function ageBadge(hours: number): { tone: "emerald" | "amber" | "red" | "rose"; label: string } {
  if (hours < 6) return { tone: "emerald", label: `${Math.round(hours)}h` };
  if (hours < 24) return { tone: "amber", label: `${Math.round(hours)}h` };
  if (hours < 72) return { tone: "red", label: `${Math.round(hours)}h` };
  return { tone: "rose", label: `${Math.round(hours)}h` };
}

function priorityRank(item: HumanQueueItem): number {
  const prio = String(item.priority || "low").toLowerCase();
  if (prio === "critical") return 0;
  if (prio === "warning") return 1;
  return 2;
}

export interface HumanTabProps {
  data: HumanQueueResponse | null;
}

export function HumanTab({ data }: HumanTabProps) {
  const router = useRouter();
  const rawItems = data?.items || [];
  const stats = data?.stats;
  const alerts = (data?.systemAlerts || []).slice(0, 30);
  const critical = alerts.filter((a) => String(a.priority || "").toLowerCase() === "critical");
  const warning = alerts.filter((a) => String(a.priority || "").toLowerCase() === "warning");

  // Filters
  const [riskFilter, setRiskFilter] = useState<string>("all");
  const [clientFilter, setClientFilter] = useState<string>("all");
  const [showFilters, setShowFilters] = useState(false);

  // Unique clients for filter dropdown
  const uniqueClients = useMemo(() => {
    const map = new Map<string, number>();
    rawItems.forEach((it) => {
      const name = it.client_name || it.client_id || "system";
      map.set(name, (map.get(name) || 0) + 1);
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [rawItems]);

  // Sort + filter
  const items = useMemo(() => {
    let list = [...rawItems];
    if (riskFilter !== "all") {
      list = list.filter((it) => (it.priority || "low").toLowerCase() === riskFilter);
    }
    if (clientFilter !== "all") {
      list = list.filter((it) => {
        const name = it.client_name || it.client_id || "system";
        return name === clientFilter;
      });
    }
    list.sort((a, b) => {
      const pr = priorityRank(a) - priorityRank(b);
      if (pr !== 0) return pr;
      const aHours = a.age_hours ?? 0;
      const bHours = b.age_hours ?? 0;
      return bHours - aHours;
    });
    return list;
  }, [rawItems, riskFilter, clientFilter]);

  // Selection + busy + feedback state
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busyItems, setBusyItems] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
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

  const toggleSelected = useCallback((id: string | number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const key = String(id);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    if (selected.size === Math.min(items.length, 20)) setSelected(new Set());
    else setSelected(new Set(items.slice(0, 20).map((i) => String(i.id))));
  }, [items, selected]);

  const handleApprove = useCallback(
    async (id: number | string) => {
      setBusy(id, true);
      setFeedbackFor(id, true, "Approving…");
      try {
        const r = await approveQueueItem(id);
        if (r.ok) {
          setFeedbackFor(id, true, "Approved. Item diproses queue-processor.");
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

  const handleBulk = useCallback(
    async (action: "approve" | "reject") => {
      const ids = Array.from(selected);
      if (ids.length === 0) return;
      setBulkBusy(true);
      try {
        const r = await bulkQueueAction(action, ids);
        if (r.ok) {
          setFeedback({
            __bulk: {
              ok: true,
              message: `${action === "approve" ? "Approved" : "Rejected"} ${r.count ?? ids.length} items.`,
            },
          });
          setSelected(new Set());
        } else {
          setFeedback({
            __bulk: {
              ok: false,
              message: r.error || `Bulk ${action} failed.`,
            },
          });
        }
        router.refresh();
      } catch (err) {
        setFeedback({
          __bulk: {
            ok: false,
            message: err instanceof Error ? err.message : "unknown error",
          },
        });
      } finally {
        setBulkBusy(false);
      }
    },
    [selected, router],
  );

  const handleApproveLow = useCallback(async () => {
    const lowItems = items.filter(
      (it) => (it.priority || "low").toLowerCase() === "low" && it.auto_approve_eligible,
    );
    if (lowItems.length === 0) return;
    setBulkBusy(true);
    try {
      const ids = lowItems.map((it) => String(it.id));
      const r = await bulkQueueAction("approve", ids);
      if (r.ok) {
        setFeedback({
          __bulk: {
            ok: true,
            message: `Approved ${r.count ?? ids.length} low-risk items.`,
          },
        });
      }
      router.refresh();
    } catch {
      // silent
    } finally {
      setBulkBusy(false);
    }
  }, [items, router]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "Escape") {
        setSelected(new Set());
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "a") {
        e.preventDefault();
        setSelected(new Set(items.slice(0, 20).map((i) => String(i.id))));
        return;
      }

      if (e.shiftKey && e.key === "A") {
        if (selected.size > 0) handleBulk("approve");
        return;
      }

      if (e.shiftKey && e.key === "R") {
        if (selected.size > 0) handleBulk("reject");
        return;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selected, items, handleBulk]);

  return (
    <div className="space-y-4">
      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
        <StatCard
          title="Strategy items"
          value={stats?.strategy ?? 0}
          icon={User}
          description={`${stats?.total ?? items.length} total`}
        />
        <StatCard
          title="Reports"
          value={stats?.reports ?? 0}
          icon={FileText}
          description={`${stats?.negativeKeywords ?? 0} neg-keyword`}
        />
        <StatCard
          title="Stale > 24h"
          value={stats?.stale24h ?? 0}
          icon={AlertOctagon}
          description={`${stats?.stale72h ?? 0} stale > 72h`}
        />
        <StatCard
          title="System events"
          value={stats?.systemEvents ?? 0}
          icon={Bell}
          description="background noise (not approval)"
        />
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowFilters((s) => !s)}
          className="h-7 gap-1 text-xs"
        >
          <Filter className="size-3" />
          Filter
          <ChevronDown className={`size-3 transition-transform ${showFilters ? "rotate-180" : ""}`} />
        </Button>
        {showFilters && (
          <>
            <select
              value={clientFilter}
              onChange={(e) => setClientFilter(e.target.value)}
              className="h-7 rounded-md border bg-background px-2 text-xs"
            >
              <option value="all">Semua client</option>
              {uniqueClients.map(([name, count]) => (
                <option key={name} value={name}>
                  {name} ({count})
                </option>
              ))}
            </select>
            <select
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value)}
              className="h-7 rounded-md border bg-background px-2 text-xs"
            >
              <option value="all">Semua prioritas</option>
              <option value="critical">Critical</option>
              <option value="warning">Warning</option>
              <option value="low">Low</option>
            </select>
            {(clientFilter !== "all" || riskFilter !== "all") && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => { setClientFilter("all"); setRiskFilter("all"); }}
              >
                Reset
              </Button>
            )}
          </>
        )}
        {clientFilter !== "all" && (
          <Badge variant="outline" className="text-xs">
            Client: {clientFilter}
          </Badge>
        )}
        {riskFilter !== "all" && (
          <Badge variant="outline" className="text-xs">
            Risk: {riskFilter}
          </Badge>
        )}
      </div>

      {/* Approval items */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm">
                Awaiting your decision ({items.length})
              </CardTitle>
              <CardDescription>
                Items the AI has routed to you for approval before execution
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={selectAll}
                className="h-7 text-xs"
              >
                {selected.size === Math.min(items.length, 20)
                  ? "Deselect all"
                  : "Select all"}
              </Button>
              {selected.size > 0 && (
                <>
                  <Button
                    size="sm"
                    variant="default"
                    onClick={() => handleBulk("approve")}
                    disabled={bulkBusy}
                    className="h-7 text-xs gap-1"
                  >
                    {bulkBusy ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Check className="size-3" />
                    )}
                    Approve {selected.size}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => handleBulk("reject")}
                    disabled={bulkBusy}
                    className="h-7 text-xs gap-1"
                  >
                    {bulkBusy ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <X className="size-3" />
                    )}
                    Reject {selected.size}
                  </Button>
                </>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={handleApproveLow}
                disabled={bulkBusy}
                className="h-7 text-xs gap-1"
              >
                <Check className="size-3" />
                Approve All LOW
              </Button>
            </div>
          </div>
          {feedback.__bulk && (
            <p
              className={`mt-2 text-xs ${feedback.__bulk.ok ? "text-green-500" : "text-destructive/80"}`}
            >
              {feedback.__bulk.message}
            </p>
          )}
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <div className="rounded-md border border-dashed bg-muted/20 px-4 py-8 text-center">
              <User className="mx-auto mb-2 size-5 text-muted-foreground" />
              <p className="text-sm font-medium">Queue clear</p>
              <p className="text-xs text-muted-foreground">
                No items awaiting your decision. Auto-approved items move directly to workers.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {items.slice(0, 20).map((it) => (
                <HumanItemRow
                  key={it.id}
                  item={it}
                  selected={selected.has(String(it.id))}
                  busy={busyItems.has(String(it.id))}
                  feedback={feedback[String(it.id)]}
                  onSelect={toggleSelected}
                  onApprove={handleApprove}
                  onReject={handleReject}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* System alerts (background noise) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">
            System alerts ({data?.systemAlerts?.length ?? 0})
          </CardTitle>
          <CardDescription>
            Background events from the AI that are not approval items.
            {critical.length > 0 ? ` ${critical.length} critical, ${warning.length} warning (in latest 30).` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {alerts.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              No system alerts
            </p>
          ) : (
            <div className="space-y-1.5">
              {alerts.map((a, i) => (
                <SystemAlertRow key={a.id ?? i} alert={a} />
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function HumanItemRow({
  item,
  selected,
  busy,
  feedback,
  onSelect,
  onApprove,
  onReject,
}: {
  item: HumanQueueItem;
  selected: boolean;
  busy: boolean;
  feedback?: { ok: boolean; message: string };
  onSelect: (id: number | string) => void;
  onApprove: (id: number | string) => void;
  onReject: (id: number | string) => void;
}) {
  const prio = String(item.priority || "low").toLowerCase();
  const hours = item.age_hours ?? 0;
  const age = ageBadge(hours);
  return (
    <div
      className={`rounded-md border px-3 py-2 transition-colors ${
        selected ? "border-primary bg-primary/5" : "bg-card/50 hover:bg-accent"
      }`}
    >
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onSelect(item.id)}
          disabled={busy}
          className="mt-1 size-4 cursor-pointer accent-primary"
          aria-label={`Select item #${item.id}`}
        />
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
            ) : null}
            <Badge
              variant={PRIORITY_TONE[prio] || "secondary"}
              className="text-xs"
            >
              {prio}
            </Badge>
            <Badge
              variant={age.tone === "emerald" ? "success" : age.tone === "amber" ? "warning" : "destructive"}
              className="text-xs tabular-nums"
            >
              {age.label}
            </Badge>
            {item.auto_approve_eligible ? (
              <Badge variant="success" className="text-xs">
                auto
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {item.recommendation}
          </p>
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
          <p className="text-xs text-muted-foreground">
            {item.created_at ? relativeTime(item.created_at) : ""}
          </p>
        </div>
      </div>
    </div>
  );
}

function SystemAlertRow({ alert }: { alert: HumanQueueSystemAlert }) {
  const prio = String(alert.priority || "info").toLowerCase();
  return (
    <div className="flex items-start gap-2 rounded-md border bg-card/30 px-3 py-1.5 text-xs">
      <Badge
        variant={PRIORITY_TONE[prio] || "secondary"}
        className="shrink-0 text-[9px] uppercase"
      >
        {prio}
      </Badge>
      <div className="min-w-0 flex-1">
        <p className="truncate">{alert.summary || alert.event_type || "—"}</p>
        <p className="text-xs text-muted-foreground">
          {alert.client_name || alert.client_id || "system"}
          {alert.event_type ? ` · ${alert.event_type}` : ""}
        </p>
      </div>
      <p className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {alert.created_at ? relativeTime(alert.created_at) : ""}
      </p>
    </div>
  );
}
