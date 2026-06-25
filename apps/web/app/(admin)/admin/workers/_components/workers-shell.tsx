"use client";

import { useMemo, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useWSChannel, useWSStatus } from "@/components/providers/ws-provider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatCard } from "@/components/layout/stat-card";
import {
  Cpu,
  ShieldCheck,
  AlertTriangle,
  Clock,
  PauseCircle,
  PowerOff,
  PlayCircle,
  HeartPulse,
  RefreshCw,
  Search,
  ChevronDown,
  ChevronRight,
  Zap,
} from "lucide-react";
import type {
  WorkerItem,
  WorkersAggregate,
  WorkerCategory,
} from "@/lib/api/types";
import { cn } from "@/lib/utils";
import {
  categorizeWorker,
  runWorker,
  pauseWorker,
  resetWorker,
} from "@/lib/api/admin";
import { RelativeTime, PageHeader, AdminBadge, HeroKpi } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import { NumberTicker } from "@/components/ui/magic/number-ticker";
import { BorderBeam } from "@/components/ui/magic/border-beam";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { AnimatedGradientText } from "@/components/ui/magic/animated-gradient-text";
import { ShimmerButton } from "@/components/ui/magic/shimmer-button";

interface WorkersShellProps {
  workers: WorkerItem[];
  aggregate: WorkersAggregate;
  healthScore: number | null;
  healthEmoji: string | null;
  openAlerts: number;
}

type Tab = "all" | "HEALTHY" | "WARNING" | "SILENT_FAIL" | "NEVER_RUN" | "DISABLED" | "STALE";

const CATEGORY_ORDER: WorkerCategory[] = ["SILENT_FAIL", "WARNING", "STALE", "NEVER_RUN", "HEALTHY", "DISABLED"];

const CATEGORY_META: Record<WorkerCategory, { label: string; emoji: string; tone: "red" | "amber" | "slate" | "emerald" }> = {
  SILENT_FAIL: { label: "Silent Fail", emoji: "🔴", tone: "red" },
  WARNING: { label: "Warning", emoji: "🟡", tone: "amber" },
  STALE: { label: "Stale", emoji: "⏳", tone: "amber" },
  NEVER_RUN: { label: "Never Run", emoji: "⚪", tone: "slate" },
  HEALTHY: { label: "Healthy", emoji: "🟢", tone: "emerald" },
  DISABLED: { label: "Disabled", emoji: "💤", tone: "slate" },
};

export function WorkersShell({
  workers,
  aggregate,
  healthScore,
  healthEmoji,
  openAlerts,
}: WorkersShellProps) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ worker: string; msg: string; ok: boolean } | null>(null);
  const { ok: wsOk } = useWSStatus();

  const onWorkerEvent = useCallback(() => { router.refresh(); }, [router]);
  useWSChannel("workers", onWorkerEvent);

  const [healthyCollapsed, setHealthyCollapsed] = useState(true);
  const [disabledCollapsed, setDisabledCollapsed] = useState(true);

  const needsAttention = useMemo(() => {
    return workers.filter((w) => {
      const c = categorizeWorker(w);
      return c === "SILENT_FAIL" || c === "STALE" || c === "WARNING" || c === "NEVER_RUN";
    });
  }, [workers]);

  const filtered = useMemo(() => {
    let list = workers;
    if (tab !== "all") {
      list = list.filter((w) => categorizeWorker(w) === tab);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((w) => w.worker_name.toLowerCase().includes(q));
    }
    return list;
  }, [workers, tab, search]);

  const grouped = useMemo(() => {
    if (tab !== "all") return null;
    const groups: Record<WorkerCategory, WorkerItem[]> = {
      SILENT_FAIL: [], WARNING: [], STALE: [], NEVER_RUN: [], HEALTHY: [], DISABLED: [],
    };
    for (const w of filtered) {
      const c = categorizeWorker(w);
      groups[c].push(w);
    }
    return groups;
  }, [filtered, tab]);

  const tabs: Array<{ key: Tab; label: string; count: number; emoji: string }> = [
    { key: "all", label: "All", count: aggregate.total, emoji: "📋" },
    { key: "SILENT_FAIL", label: "Silent-fail", count: aggregate.silentFail, emoji: "🔴" },
    { key: "WARNING", label: "Warning", count: aggregate.warning, emoji: "🟡" },
    { key: "STALE", label: "Stale", count: aggregate.stale, emoji: "⏳" },
    { key: "HEALTHY", label: "Healthy", count: aggregate.healthy, emoji: "🟢" },
    { key: "DISABLED", label: "Disabled", count: aggregate.disabled, emoji: "💤" },
    { key: "NEVER_RUN", label: "Never-run", count: aggregate.neverRun, emoji: "⚪" },
  ];

  async function handleRun(workerName: string) {
    setBusy(workerName);
    setFeedback(null);
    const r = await runWorker(workerName);
    setBusy(null);
    setFeedback({
      worker: workerName,
      msg: r.ok ? "Triggered run" : `Failed: ${r.error || "unknown"}`,
      ok: r.ok,
    });
    if (r.ok) router.refresh();
    setTimeout(() => setFeedback(null), 4000);
  }

  async function handlePause(workerName: string, mode: "pause" | "resume" = "pause") {
    setBusy(workerName);
    setFeedback(null);
    const r = await pauseWorker(workerName, mode);
    setBusy(null);
    setFeedback({
      worker: workerName,
      msg: r.ok ? (mode === "resume" ? "Resumed" : "Paused") : `Failed: ${r.error || "unknown"}`,
      ok: r.ok,
    });
    if (r.ok) router.refresh();
    setTimeout(() => setFeedback(null), 4000);
  }

  async function handleReset(workerName: string) {
    setBusy(workerName);
    setFeedback(null);
    const r = await resetWorker(workerName);
    setBusy(null);
    const msg = r.ok
      ? `Reset OK${r.cronReenabled ? ` (cron re-enabled: ${r.cronName || ""})` : ""}${r.dbRowsUpdated ? ` · ${r.dbRowsUpdated} row` : ""}`
      : `Failed: ${r.error || "unknown"}`;
    setFeedback({ worker: workerName, msg, ok: r.ok });
    if (r.ok) router.refresh();
    setTimeout(() => setFeedback(null), 4000);
  }

  const silentFail = aggregate.silentFail;
  const statusLine = silentFail > 0
    ? `🔴 ${silentFail} worker silent-fail — perlu investigasi`
    : aggregate.disabled > 0
      ? `💤 ${aggregate.disabled} worker disabled manual`
      : `🟢 Semua worker ${aggregate.healthy} running normal ✨`;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Cpu className="size-3.5" />
            <span>Workers</span>
            <span className="text-border">/</span>
            <span>Health Pulse</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            <AnimatedGradientText>Monitor Worker</AnimatedGradientText>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{statusLine}</p>
        </div>
        <AdminBadge tone={wsOk ? "emerald" : "amber"} label={wsOk ? "LIVE" : "POLLING"} icon={<RefreshCw className={cn("size-3", !wsOk && "animate-pulse")} />} />
      </div>

      {/* KPI strip */}
      <BlurFade delay={0.1}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <MagicCard className="p-0">
            <div className="relative">
              <BorderBeam size={40} duration={8} colorFrom="#9E7AFF" colorTo="#FE8BBB" />
              <HeroKpi
                label="⚙️ Total"
                value={<NumberTicker value={aggregate.total} className="text-xl font-bold" />}
                icon={<Cpu className="size-5" />}
                sub={`${aggregate.healthy} healthy`}
                hint="Semua worker"
                tone="neutral"
                variant="compact"
              />
            </div>
          </MagicCard>
          <MagicCard className="p-0">
            <div className="relative">
              <HeroKpi
                label="🔴 Silent-fail"
                value={<NumberTicker value={silentFail} className="text-xl font-bold" />}
                icon={<AlertTriangle className="size-5" />}
                sub="≥3x gagal berturut"
                hint="Perlu investigasi"
                tone={silentFail > 0 ? "bad" : "ok"}
                variant="compact"
              />
            </div>
          </MagicCard>
          <MagicCard className="p-0">
            <div className="relative">
              <HeroKpi
                label="💤 Disabled"
                value={<NumberTicker value={aggregate.disabled} className="text-xl font-bold" />}
                icon={<PowerOff className="size-5" />}
                sub="Manual pause"
                hint="Off sementara"
                tone={aggregate.disabled > 0 ? "warn" : "ok"}
                variant="compact"
              />
            </div>
          </MagicCard>
          <MagicCard className="p-0">
            <div className="relative">
              <HeroKpi
                label="⏳ Stale"
                value={<NumberTicker value={aggregate.stale} className="text-xl font-bold" />}
                icon={<Clock className="size-5" />}
                sub="Belum run lama"
                hint="Marked stale"
                tone={aggregate.stale > 0 ? "warn" : "ok"}
                variant="compact"
              />
            </div>
          </MagicCard>
        </div>
      </BlurFade>

      {/* WORKFLOW GUIDE — explains how to use this page */}
      <BlurFade delay={0.2}>
        <WorkflowGuide
        title="Cara handle workers yang bermasalah"
        steps={[
          {
            emoji: "1",
            title: "Cek kategori 'Silent-fail' dulu",
            description: "Ini yang paling kritis — worker gagal berturut-turut tanpa error jelas. Biasanya API rate limit / credential expired.",
          },
          {
            emoji: "2",
            title: "Klik worker untuk lihat detail",
            description: "Lihat last error message, last successful run, dan cron schedule. Ini kasih clue root cause.",
          },
          {
            emoji: "3",
            title: "Pilih aksi: Run / Reset / Pause",
            description: "Run Now = trigger manual. Reset = hapus error state & re-enable cron. Pause = stop sementara kalau ada deploy.",
          },
          {
            emoji: "4",
            title: "Monitor 1 menit setelah Run",
            description: "Worker yang healthy akan pindah ke tab 'Healthy' otomatis. Kalau masih di 'Silent-fail', perlu investigasi lebih dalam.",
          },
        ]}
        tips={[
          "Worker 'Stale' biasanya karena cron tidak aktif — cek `Schedules` page.",
          "Jangan pause worker penting (openclaw-controller, cns-watcher) — ini kritikal untuk sistem.",
          "Klik 'Logs' di setiap worker untuk lihat execution history.",
        ]}
      />
      </BlurFade>

      {/* Health score */}
      {healthScore != null && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <HeartPulse className="h-4 w-4" />
              System Health
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col sm:flex-row items-center gap-4">
              <div className="text-4xl">{healthEmoji}</div>
              <div>
                <div className="text-2xl font-bold">{healthScore}/100</div>
                <div className="text-xs text-muted-foreground">
                  {openAlerts} open alerts · {aggregate.silentFail + aggregate.stale} need attention
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Feedback toast */}
      {feedback && (
        <div
          className={
            feedback.ok
              ? "rounded-md border border-success/20 bg-success/5 dark:bg-success/20 dark:border-success/80 p-3 text-sm"
              : "rounded-md border border-destructive/20 bg-destructive/5 dark:bg-destructive/20 dark:border-destructive/80 p-3 text-sm"
          }
        >
          <span className="font-medium">{feedback.worker}:</span> {feedback.msg}
        </div>
      )}

      {/* Perlu Perhatian — SILENT_FAIL di atas! */}
      {needsAttention.length > 0 && (
        <MagicCard className="border-orange-300 dark:border-orange-800/60">
          <BorderBeam size={60} duration={6} colorFrom="#ff6b35" colorTo="#f59e0b" />
          <CardHeader className="bg-orange-50/50 dark:bg-orange-900/10">
            <CardTitle className="text-base flex items-center gap-2 text-orange-700 dark:text-orange-400">
              <AlertTriangle className="h-4 w-4" />
              Perlu Perhatian ({needsAttention.length})
              <ShimmerButton
                className="h-7 text-xs gap-1"
                onClick={async () => {
                  for (const w of needsAttention) {
                    await handleRun(w.worker_name);
                  }
                }}
              >
                <PlayCircle className="h-3 w-3" />
                Run All Failed
              </ShimmerButton>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 space-y-2">
            {needsAttention.slice(0, 8).map((w) => {
              const cat = categorizeWorker(w);
              return (
                <div key={w.key || w.worker_name} className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border border-border/60 bg-card">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm">{w.worker_name}</span>
                      <CategoryBadge category={cat} />
                      {(w.consecutive_failures || 0) > 0 && (
                        <Badge variant="destructive" className="text-xs">
                          {w.consecutive_failures}× fail
                        </Badge>
                      )}
                    </div>
                    {w.error_message && (
                      <p className="text-xs text-destructive dark:text-destructive/80 truncate mt-0.5">
                        {w.error_message}
                      </p>
                    )}
                    <LastSuccessLabel worker={w} />
                  </div>
                  <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                    <Button
                      size="sm"
                      variant="default"
                      className="h-7 px-2 text-xs gap-1"
                      onClick={() => handleRun(w.worker_name)}
                      disabled={busy === w.worker_name}
                    >
                      <PlayCircle className="h-3 w-3" />
                      <span className="hidden sm:inline">Tindak Sekarang</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      onClick={() => handleReset(w.worker_name)}
                      disabled={busy === w.worker_name}
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span className="hidden sm:inline">Reset</span>
                    </Button>
                  </div>
                </div>
              );
            })}
            {needsAttention.length > 8 && (
              <div className="text-center text-xs text-muted-foreground pt-1">
                + {needsAttention.length - 8} more — use tabs for full list
              </div>
            )}
          </CardContent>
        </MagicCard>
      )}

      {/* Search + Tabs */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="text-muted-foreground absolute left-2.5 top-1/2 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search worker by name..."
            className="pl-9"
          />
        </div>
        <div role="tablist" aria-label="Worker filters" className="flex items-center gap-1 border-b overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
                e.preventDefault();
                const idx = tabs.findIndex((x) => x.key === tab);
                let next = idx;
                if (e.key === "ArrowRight") next = (idx + 1) % tabs.length;
                else if (e.key === "ArrowLeft") next = (idx - 1 + tabs.length) % tabs.length;
                else if (e.key === "Home") next = 0;
                else if (e.key === "End") next = tabs.length - 1;
                setTab(tabs[next].key);
              }}
              className={
                tab === t.key
                  ? "px-3 py-2 text-sm font-medium border-b-2 border-primary text-foreground whitespace-nowrap"
                  : "px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground whitespace-nowrap"
              }
            >
              {t.emoji} {t.label} ({t.count})
            </button>
          ))}
        </div>
      </div>

      {/* Worker list */}
      <div className="space-y-2">
        {tab === "all" && grouped ? (
          <>
            {CATEGORY_ORDER.map((cat) => {
              const items = grouped[cat];
              if (items.length === 0) return null;

              const isCollapsed = cat === "HEALTHY" ? healthyCollapsed : cat === "DISABLED" ? disabledCollapsed : false;
              const setCollapsed = cat === "HEALTHY" ? setHealthyCollapsed : cat === "DISABLED" ? setDisabledCollapsed : null;
              const meta = CATEGORY_META[cat];

              if (setCollapsed) {
                return (
                  <Card key={cat}>
                    <button
                      type="button"
                      onClick={() => setCollapsed((c) => !c)}
                      className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-muted/30 transition-colors"
                    >
                      <span className="text-sm font-medium flex items-center gap-2">
                        <span>{meta.emoji}</span>
                        {meta.label} ({items.length})
                      </span>
                      <span className="text-xs text-muted-foreground flex items-center gap-1">
                        {isCollapsed ? "Click to expand" : "Click to collapse"}
                        {isCollapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      </span>
                    </button>
                    {!isCollapsed && (
                      <CardContent className="p-3 space-y-2">
                        {items.map((w, i) => (
                          <WorkerRow
                            key={w.key || `${w.worker_name}-${cat}-${i}`}
                            worker={w}
                            busy={busy === w.worker_name}
                            onRun={() => handleRun(w.worker_name)}
                            onPause={() => handlePause(w.worker_name, isCurrentlyPaused(w) ? "resume" : "pause")}
                            onReset={() => handleReset(w.worker_name)}
                          />
                        ))}
                      </CardContent>
                    )}
                  </Card>
                );
              }

              return (
                <div key={cat} className="space-y-2">
                  <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground px-1">
                    <span>{meta.emoji}</span>
                    {meta.label} ({items.length})
                  </div>
                  {items.map((w, i) => (
                    <WorkerRow
                      key={w.key || `${w.worker_name}-${cat}-${i}`}
                      worker={w}
                      busy={busy === w.worker_name}
                      onRun={() => handleRun(w.worker_name)}
                      onPause={() => handlePause(w.worker_name, isCurrentlyPaused(w) ? "resume" : "pause")}
                      onReset={() => handleReset(w.worker_name)}
                    />
                  ))}
                </div>
              );
            })}
          </>
        ) : (
          filtered.map((w, i) => (
            <WorkerRow
              key={w.key || `${w.worker_name}-${i}`}
              worker={w}
              busy={busy === w.worker_name}
              onRun={() => handleRun(w.worker_name)}
              onPause={() => handlePause(w.worker_name, isCurrentlyPaused(w) ? "resume" : "pause")}
              onReset={() => handleReset(w.worker_name)}
            />
          ))
        )}
        {tab !== "all" && filtered.length === 0 && (
          <div className="text-center py-12 text-sm text-muted-foreground">
            No workers in this filter
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── Worker Row ────────────────────────────────────────────────────── */

function WorkerRow({
  worker,
  busy,
  onRun,
  onPause,
  onReset,
}: {
  worker: WorkerItem;
  busy: boolean;
  onRun: () => void;
  onPause: () => void;
  onReset: () => void;
}) {
  const cat = categorizeWorker(worker);
  const isDisabled = isCurrentlyPaused(worker);
  const failures = worker.consecutive_failures || 0;
  const canReset =
    isDisabled ||
    failures > 0 ||
    (typeof worker.status === "string" &&
      ["disabled", "stale", "warning", "silent_fail"].includes(worker.status.toLowerCase()));

  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1">
              <StatusDot worker={worker} />
              <span className="font-medium">{worker.worker_name}</span>
              <CategoryBadge category={cat} />
              {failures > 0 && (
                <Badge variant="destructive" className="text-xs">
                  {failures}× fail
                </Badge>
              )}
              {worker.cron_enabled === false && (
                <AdminBadge label="cron off" tone="slate" className="text-xs" />
              )}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs text-muted-foreground">
              <div>
                <span className="block text-xs uppercase tracking-wide">Last run</span>
                <RelativeTime iso={worker.last_run} />
              </div>
              <div>
                <span className="block text-xs uppercase tracking-wide">Last success</span>
                <LastSuccessLabel worker={worker} />
              </div>
              <div>
                <span className="block text-xs uppercase tracking-wide">Updated</span>
                <RelativeTime iso={worker.updated_at} />
              </div>
              <div>
                <span className="block text-xs uppercase tracking-wide">Work done</span>
                <span className="text-foreground font-medium">
                  {worker.actual_work_done ?? 0}
                </span>
              </div>
            </div>
            {worker.error_message && (
              <div className="mt-2 text-xs text-destructive dark:text-destructive/80 truncate">
                {worker.error_message}
              </div>
            )}
            {worker.disabled_reason && (
              <div className="mt-1 text-xs text-muted-foreground italic">
                reason: {worker.disabled_reason}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Button
              size="sm"
              variant="outline"
              onClick={onRun}
              disabled={busy}
              title="Trigger run now"
            >
              <PlayCircle className="h-3 w-3" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={onPause}
              disabled={busy}
              title={isDisabled ? "Resume worker" : "Pause worker"}
            >
              {isDisabled ? <PlayCircle className="h-3 w-3" /> : <PauseCircle className="h-3 w-3" aria-hidden="true" />}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={onReset}
              disabled={busy || !canReset}
              title={
                canReset
                  ? "Reset worker state (re-enable cron + clear errors)"
                  : "Nothing to reset (worker is healthy)"
              }
              aria-label={canReset ? "Reset worker state" : "Nothing to reset"}
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/* ─── Status Dot (color-coded) ──────────────────────────────────────── */

function StatusDot({ worker }: { worker: WorkerItem }) {
  const cat = categorizeWorker(worker);
  const colorMap: Record<WorkerCategory, string> = {
    HEALTHY: "bg-success/50",
    WARNING: "bg-warning/50",
    SILENT_FAIL: "bg-destructive/50",
    STALE: "bg-yellow-500",
    DISABLED: "bg-zinc-400",
    NEVER_RUN: "bg-zinc-300",
  };
  return (
    <span
      className={cn("size-2 rounded-full shrink-0", colorMap[cat])}
      title={CATEGORY_META[cat].label}
    />
  );
}

/* ─── Last Success (color-coded) ────────────────────────────────────── */

function LastSuccessLabel({ worker }: { worker: WorkerItem }) {
  if (!worker.last_success) {
    return (
      <span className="text-xs text-zinc-400 italic">never</span>
    );
  }

  const now = Date.now();
  const successTime = new Date(worker.last_success).getTime();
  const hoursSince = (now - successTime) / (1000 * 60 * 60);

  let colorClass = "text-foreground";
  if (hoursSince > 24) colorClass = "text-destructive font-medium";
  else if (hoursSince > 6) colorClass = "text-warning";

  return (
    <span className={cn("text-xs", colorClass)}>
      <RelativeTime iso={worker.last_success} />
      {hoursSince > 24 && " ⚠️"}
    </span>
  );
}

/* ─── Category Badge ────────────────────────────────────────────────── */

function CategoryBadge({ category }: { category: WorkerCategory }) {
  const toneMap: Record<WorkerCategory, "emerald" | "amber" | "red" | "slate" | "rose"> = {
    HEALTHY: "emerald",
    WARNING: "amber",
    SILENT_FAIL: "red",
    STALE: "amber",
    DISABLED: "slate",
    NEVER_RUN: "slate",
  };
  const meta = CATEGORY_META[category];
  return (
    <AdminBadge
      label={meta.label}
      tone={toneMap[category]}
      className="text-xs"
    />
  );
}

/* ─── Helpers ───────────────────────────────────────────────────────── */

function isCurrentlyPaused(worker: WorkerItem): boolean {
  if (worker.disabled_at) return true;
  if (typeof worker.status === "string" && worker.status.toLowerCase() === "disabled") {
    return true;
  }
  return false;
}
