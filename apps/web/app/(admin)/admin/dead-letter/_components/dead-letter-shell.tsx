"use client";

import { useState, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  Inbox,
  AlertTriangle,
  Clock,
  Layers,
  RefreshCw,
  Trash2,
  RotateCcw,
  Send,
  Check,
  X,
  AlertOctagon,
} from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { StatCard } from "@/components/layout/stat-card";
import { DataFreshness } from "@/components/layout/data-freshness";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { DeadLetterItem, DeadLetterResponse } from "@/lib/api/types";
import {
  retryDeadLetterItem,
  requeueDeadLetterItem,
  dismissDeadLetterItem,
  bulkDlqAction,
} from "@/lib/api/admin";

type FilterKey = "all" | "retryable" | "high_risk" | "stale_72h";
type ActionKey = "retry" | "requeue_human" | "requeue_brain" | "dismiss";

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: "all", label: "All" },
  { key: "retryable", label: "Retryable" },
  { key: "high_risk", label: "High risk" },
  { key: "stale_72h", label: "Stale > 72h" },
];

const PRIORITY_TONE: Record<string, "destructive" | "warning" | "success" | "secondary"> = {
  critical: "destructive",
  high: "destructive",
  medium: "warning",
  low: "success",
};

const STATUS_TONE: Record<string, "destructive" | "warning" | "secondary"> = {
  dead_letter: "destructive",
  failed: "destructive",
  rejected: "warning",
};

export interface DeadLetterShellProps {
  data: DeadLetterResponse | null;
}

export function DeadLetterShell({ data }: DeadLetterShellProps) {
  const router = useRouter();
  const items = data?.items || [];
  const source = data?.source || "unknown";
  const ts = data?.timestamp ? new Date(data.timestamp) : new Date();

  // Local UI state
  const [filter, setFilter] = useState<FilterKey>("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busyItems, setBusyItems] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [feedback, setFeedback] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});

  // Derived stats
  const retryable = items.filter((i) => i.status === "failed");
  const highRisk = items.filter(
    (i) => String(i.risk_level || "").toLowerCase() === "high" || String(i.risk_level || "").toLowerCase() === "critical",
  );
  const stale72h = items.filter((i) => (i.age_hours ?? 0) >= 72);
  const oldest = items.reduce((m, i) => Math.max(m, i.age_hours ?? 0), 0);

  // Filtered view
  const filtered = useMemo(() => {
    if (filter === "all") return items;
    if (filter === "retryable") return retryable;
    if (filter === "high_risk") return highRisk;
    if (filter === "stale_72h") return stale72h;
    return items;
  }, [items, filter, retryable, highRisk, stale72h]);

  const byActionArea = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of items) {
      const k = it.action_area || "unknown";
      m.set(k, (m.get(k) || 0) + 1);
    }
    return Array.from(m.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
  }, [items]);

  // ── helpers ──
  const setBusy = useCallback((id: string, busy: boolean) => {
    setBusyItems((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const setFeedbackFor = useCallback(
    (id: string, ok: boolean, message: string) => {
      setFeedback((prev) => ({ ...prev, [id]: { ok, message } }));
    },
    [],
  );

  const toggleSelected = useCallback((id: number | string) => {
    const key = String(id);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const selectAllFiltered = useCallback(() => {
    if (selected.size === filtered.length && filtered.length > 0) {
      setSelected(new Set());
    } else {
      setSelected(new Set(filtered.map((i) => String(i.id))));
    }
  }, [filtered, selected.size]);

  // ── per-row handlers ──
  const handleAction = useCallback(
    async (id: number | string, action: ActionKey) => {
      const key = String(id);
      setBusy(key, true);
      setFeedbackFor(key, true, `${actionLabel(action)}…`);
      let r;
      if (action === "retry") r = await retryDeadLetterItem(id);
      else if (action === "requeue_human") r = await requeueDeadLetterItem(id, "human");
      else if (action === "requeue_brain") r = await requeueDeadLetterItem(id, "brain");
      else r = await dismissDeadLetterItem(id, "Admin dismiss from /admin/dead-letter");
      if (r.ok) {
        setFeedbackFor(key, true, `${actionLabel(action)} berhasil.`);
      } else if ("code" in r && r.code === "BRAIN_REQUEUE_RISK_BLOCKED") {
        setFeedbackFor(key, false, `${r.error} Pakai 'To human' untuk item berisiko tinggi.`);
      } else {
        setFeedbackFor(key, false, r.error || `${actionLabel(action)} failed.`);
      }
      router.refresh();
      setBusy(key, false);
    },
    [router, setBusy, setFeedbackFor],
  );

  // ── bulk handlers (one POST /bulk call per action) ──
  const handleBulk = useCallback(
    async (action: ActionKey) => {
      if (selected.size === 0) return;
      setBulkBusy(true);
      setFeedbackFor("__bulk", true, `Bulk ${actionLabel(action)} on ${selected.size} items…`);
      const ids = Array.from(selected);
      const apiAction =
        action === "retry" ? "retry"
        : action === "requeue_human" ? "requeue_human"
        : action === "requeue_brain" ? "requeue_brain"
        : "dismiss";
      const r = await bulkDlqAction(apiAction, ids, "Admin bulk from /admin/dead-letter");
      const ok = r.failed === 0;
      const msg = ok
        ? `Bulk ${actionLabel(action)} selesai: ${r.success}/${ids.length} berhasil.`
        : `Bulk ${actionLabel(action)} completed with errors: ${r.success} ok, ${r.failed} failed.${r.failures[0]?.error ? " (" + r.failures[0].error + ")" : ""}`;
      setFeedbackFor("__bulk", ok, msg);
      setSelected(new Set());
      setBulkBusy(false);
      router.refresh();
    },
    [selected, router, setFeedbackFor],
  );

  const isEmpty = items.length === 0;

  return (
    <>
      <PageHeader
        title="Dead Letter"
        description="Items that failed terminal execution. Retry, requeue for human review, or dismiss."
        breadcrumbs={[{ label: "Dashboard", href: "/admin/dashboard" }, { label: "Dead Letter" }]}
        actions={
          <>
            <DataFreshness timestamp={ts} />
            <Badge variant="outline" className="font-mono text-xs">
              v2.0.0
            </Badge>
            <Button
              variant="outline"
              size="sm"
              onClick={() => router.refresh()}
              className="gap-1"
            >
              <RefreshCw className="size-3" />
              Refresh
            </Button>
          </>
        }
      />

      {/* Notice: P0-10b wired */}
      <Card className="mb-4 border-dashed border-success/40 bg-success/5">
        <CardContent className="flex items-start gap-3 py-3 text-xs">
          <AlertOctagon className="mt-0.5 size-4 shrink-0 text-success" />
          <div className="space-y-0.5">
            <p className="font-medium text-success dark:text-success/80">
              P0-10b backend wired ✓
            </p>
            <p className="text-muted-foreground">
              Retry / Requeue-to-human / Requeue-to-brain / Dismiss semuanya live via{" "}
              <code className="font-mono">/api/admin/queues/dead-letter/*</code>.
              HIGH/CRITICAL risk otomatis diblok untuk brain (perlu human approval).
              Source: <Badge variant="outline" className="ml-1 font-mono text-xs">{source}</Badge>
            </p>
          </div>
        </CardContent>
      </Card>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara handle dead letter queue"
        steps={[
          {
            emoji: "1",
            title: "Sort by oldest first",
            description: "Item paling lama biasanya paling critical. Default sort: oldest first.",
          },
          {
            emoji: "2",
            title: "Klik item → lihat error reason",
            description: "Tiap item punya 'Last error' yang nunjukin kenapa gagal. Contoh: API rate limit, OAuth expired, etc.",
          },
          {
            emoji: "3",
            title: "Pilih aksi: Retry / Requeue / Dismiss",
            description: "Retry = coba lagi. Requeue-to-human = kirim ke Queues untuk review. Dismiss = hapus (hati-hati).",
          },
          {
            emoji: "4",
            title: "Bulk action dengan checkbox",
            description: "Pilih beberapa item serupa, lalu retry/dismiss sekaligus. Hemat waktu untuk cleanup.",
          },
        ]}
        tips={[
          "Item yang sama retry > 3x = biasanya root cause belum di-fix. Investigasi dulu sebelum retry ke-4.",
          "HIGH/CRITICAL risk otomatis ke human review. Tidak bisa di-retry langsung ke brain.",
          "Dead letter > 50 = biasanya ada sistemik issue. Cek Workers + Credentials page.",
        ]}
      />

      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard
          title="Total items"
          value={items.length}
          icon={Inbox}
          description={`${retryable.length} retryable`}
        />
        <StatCard
          title="High risk"
          value={highRisk.length}
          icon={AlertTriangle}
          description="require single approval"
        />
        <StatCard
          title="Stale > 72h"
          value={stale72h.length}
          icon={Clock}
          description={`oldest ${oldest}h`}
        />
        <StatCard
          title="Action areas"
          value={byActionArea.length}
          icon={Layers}
          description="distinct categories"
        />
      </div>

      {/* Filter + bulk actions toolbar */}
      <Card className="mt-4">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {FILTERS.map((f) => {
                const count =
                  f.key === "all"
                    ? items.length
                    : f.key === "retryable"
                    ? retryable.length
                    : f.key === "high_risk"
                    ? highRisk.length
                    : stale72h.length;
                const isActive = filter === f.key;
                return (
                  <button
                    key={f.key}
                    onClick={() => setFilter(f.key)}
                    aria-pressed={isActive}
                    className={cn(
                      "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                      isActive
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    {f.label}
                    <Badge
                      variant={isActive ? "outline" : "secondary"}
                      className="ml-1.5 h-4 px-1 text-xs tabular-nums"
                    >
                      {count}
                    </Badge>
                  </button>
                );
              })}
            </div>
            {filtered.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={selectAllFiltered}
                  className="h-7 text-xs"
                >
                  {selected.size === filtered.length && filtered.length > 0
                    ? "Deselect all"
                    : "Select all"}
                </Button>
                {selected.size > 0 && (
                  <>
                    <Button
                      size="sm"
                      variant="default"
                      disabled={bulkBusy}
                      onClick={() => handleBulk("retry")}
                      className="h-7 gap-1 text-xs"
                    >
                      {bulkBusy ? (
                        <RefreshCw className="size-3 animate-spin" />
                      ) : (
                        <RotateCcw className="size-3" />
                      )}
                      Retry {selected.size}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={bulkBusy}
                      onClick={() => handleBulk("requeue_human")}
                      className="h-7 gap-1 text-xs"
                    >
                      <Send className="size-3" />
                      To human {selected.size}
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={bulkBusy}
                      onClick={() => handleBulk("dismiss")}
                      className="h-7 gap-1 text-xs"
                    >
                      <Trash2 className="size-3" />
                      Dismiss {selected.size}
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
          {feedback["__bulk"] && (
            <p
              className={cn(
                "pt-1 text-xs",
                feedback["__bulk"].ok ? "text-green-500" : "text-yellow-500",
              )}
            >
              {feedback["__bulk"].message}
            </p>
          )}
        </CardHeader>
        <CardContent>
          {isEmpty ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <Inbox className="size-8 text-muted-foreground/30" />
              <p className="text-sm font-medium">Dead-letter queue is empty</p>
              <p className="max-w-md text-xs text-muted-foreground">
                No items have failed terminal execution. When workers retry-exhausted
                an item, it lands here for admin decision.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.slice(0, 50).map((it) => (
                <DeadLetterRow
                  key={it.id}
                  item={it}
                  selected={selected.has(String(it.id))}
                  busy={busyItems.has(String(it.id))}
                  feedback={feedback[String(it.id)]}
                  onToggle={toggleSelected}
                  onAction={handleAction}
                />
              ))}
              {filtered.length > 50 && (
                <p className="pt-2 text-center text-xs text-muted-foreground">
                  + {filtered.length - 50} more items
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* By action area breakdown */}
      {byActionArea.length > 0 && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle className="text-sm">By action area</CardTitle>
            <CardDescription>Distribution of dead-letter items by category</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {byActionArea.map(([area, count]) => (
                <div
                  key={area}
                  className="flex items-center justify-between rounded-md border bg-card/50 px-3 py-2 text-sm"
                >
                  <span className="font-mono text-xs">{area}</span>
                  <span className="w-8 text-right font-semibold tabular-nums">{count}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function DeadLetterRow({
  item,
  selected,
  busy,
  feedback,
  onToggle,
  onAction,
}: {
  item: DeadLetterItem;
  selected: boolean;
  busy: boolean;
  feedback?: { ok: boolean; message: string };
  onToggle: (id: number | string) => void;
  onAction: (id: number | string, action: ActionKey) => void;
}) {
  const status = String(item.status || "dead_letter");
  return (
    <div
      className={cn(
        "rounded-md border bg-card/50 px-3 py-2 transition-colors hover:bg-accent",
        selected && "border-primary/50 bg-primary/5",
      )}
    >
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggle(item.id)}
          className="mt-1 size-4 cursor-pointer accent-primary"
          aria-label={`Select item #${item.id}`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs text-muted-foreground">#{item.id}</span>
            <Badge variant="outline" className="text-xs">
              {item.action_area || "—"}
            </Badge>
            {item.client_name ? (
              <span className="text-xs font-medium">{item.client_name}</span>
            ) : item.client_id ? (
              <span className="text-xs text-muted-foreground">{item.client_id}</span>
            ) : null}
            {item.priority ? (
              <Badge
                variant={PRIORITY_TONE[String(item.priority).toLowerCase()] || "secondary"}
                className="text-xs"
              >
                {String(item.priority).toLowerCase()}
              </Badge>
            ) : null}
            {item.risk_level ? (
              <Badge variant="outline" className="text-xs">
                risk: {String(item.risk_level).toLowerCase()}
              </Badge>
            ) : null}
            <Badge
              variant={STATUS_TONE[status] || "secondary"}
              className="text-xs"
            >
              {status}
            </Badge>
          </div>
          {item.recommendation && (
            <p className="mt-1 line-clamp-2 text-xs">
              {stripJsonWrapper(item.recommendation)}
            </p>
          )}
          {item.dead_letter_reason && (
            <p className="mt-0.5 line-clamp-1 text-xs text-destructive">
              ⚠ {item.dead_letter_reason}
            </p>
          )}
          {feedback && (
            <p
              className={cn(
                "mt-1 text-xs",
                feedback.ok ? "text-green-500" : "text-yellow-500",
              )}
            >
              {feedback.message}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <div className="flex flex-wrap items-center justify-end gap-1">
            <Button
              size="sm"
              variant="default"
              disabled={busy}
              onClick={() => onAction(item.id, "retry")}
              className="h-6 gap-1 px-2 text-xs"
              title="Retry execution"
            >
              {busy ? (
                <RefreshCw className="size-3 animate-spin" />
              ) : (
                <RotateCcw className="size-3" />
              )}
              Retry
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => onAction(item.id, "requeue_human")}
              className="h-6 gap-1 px-2 text-xs"
              title="Send to human review queue"
            >
              <Send className="size-3" />
              To human
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => onAction(item.id, "requeue_brain")}
              className="h-6 gap-1 px-2 text-xs"
              title="Requeue to brain auto-approve"
            >
              <Check className="size-3" />
              To brain
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => onAction(item.id, "dismiss")}
              className="h-6 gap-1 px-2 text-xs"
              title="Mark as resolved without requeue"
            >
              {busy ? (
                <RefreshCw className="size-3 animate-spin" />
              ) : (
                <X className="size-3" />
              )}
              Dismiss
            </Button>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {item.age_hours ?? 0}h old
          </p>
        </div>
      </div>
    </div>
  );
}

function actionLabel(a: ActionKey): string {
  if (a === "retry") return "Retry";
  if (a === "requeue_human") return "Requeue to human";
  if (a === "requeue_brain") return "Requeue to brain";
  return "Dismiss";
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
