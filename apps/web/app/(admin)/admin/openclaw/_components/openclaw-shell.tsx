"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import {
  Brain,
  Sparkles,
  Activity,
  Timer,
  CheckCircle2,
  AlertCircle,
  Loader2,
  PlayCircle,
  Zap,
  Cpu,
  Database,
  RefreshCw,
  ArrowRight,
  ChevronRight,
  TrendingUp,
  Clock,
  Layers,
  Users,
  Settings,
  History,
  CircleDot,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { config } from "@/lib/config";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AdminBadge, RelativeTime } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { StatusDot } from "@/components/admin/v3-extras";
import type {
  OpenClawClientStatus,
  OpenClawQueueImpact,
  OpenClawRecentRun,
  OpenClawRun,
  OpenClawStage,
  OpenClawStatusResponse,
} from "@/lib/api/types";

type TabKey = "runs" | "clients" | "queue" | "config";

type RunMode = "full" | "dry-run" | "stage";

async function fetchJson<T>(path: string): Promise<T | null> {
  try {
    const base = config.apiBaseUrl.replace(/\/$/, "");
    const url = `${base}${path.startsWith("/") ? path : `/${path}`}`;
    const res = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function postJson<T>(path: string, body: Record<string, unknown>): Promise<T | null> {
  try {
    const base = config.apiBaseUrl.replace(/\/$/, "");
    const url = `${base}${path.startsWith("/") ? path : `/${path}`}`;
    const res = await fetch(url, {
      credentials: "include",
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

const STAGE_META: Record<
  string,
  { label: string; emoji: string; tone: "violet" | "blue" | "amber" | "emerald" | "rose" }
> = {
  learning: { label: "AI Learning", emoji: "🧠", tone: "violet" },
  strategy: { label: "Strategy", emoji: "🎯", tone: "blue" },
  "ads-loop": { label: "Ads Loop", emoji: "📈", tone: "amber" },
  queue: { label: "Queue Dispatch", emoji: "📤", tone: "emerald" },
  memory: { label: "Memory Indexer", emoji: "💾", tone: "rose" },
};

const STAGE_DESCRIPTION: Record<string, string> = {
  learning: "Run client AI learning per client (skip if data stale)",
  strategy: "Pipeline strategist: snapshot + delegation queue per client",
  "ads-loop": "Google Ads control loop patrol + strategist batch + action runner",
  queue: "Process approved strategy_action_queue items",
  memory: "Memory indexer sync after main execution",
};

function describeStatus(run: OpenClawRun | undefined): {
  dot: "healthy" | "warning" | "critical" | "idle";
  label: string;
  tone: "emerald" | "amber" | "rose" | "slate";
} {
  if (!run?.lastRun) return { dot: "idle", label: "Never run", tone: "slate" };
  if ((run.consecutiveFailures ?? 0) > 0)
    return {
      dot: "critical",
      label: `${run.consecutiveFailures}× fail`,
      tone: "rose",
    };
  if (run.status === "warning" || run.status === "partial-failed")
    return { dot: "warning", label: "Partial fail", tone: "amber" };
  return { dot: "healthy", label: "Healthy", tone: "emerald" };
}

function formatDuration(seconds: number | null | undefined): string {
  const s = Number(seconds ?? 0);
  if (!Number.isFinite(s) || s <= 0) return "—";
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return r > 0 ? `${m}m ${r}s` : `${m}m`;
}

function buildStages(): OpenClawStage[] {
  return [
    {
      id: "learning",
      name: "AI Learning",
      description: STAGE_DESCRIPTION.learning,
      estimated_sec: 180,
      dependsOn: [],
    },
    {
      id: "strategy",
      name: "Strategy",
      description: STAGE_DESCRIPTION.strategy,
      estimated_sec: 120,
      dependsOn: ["learning"],
    },
    {
      id: "ads-loop",
      name: "Ads Loop",
      description: STAGE_DESCRIPTION["ads-loop"],
      estimated_sec: 240,
      dependsOn: ["strategy"],
    },
    {
      id: "queue",
      name: "Queue Dispatch",
      description: STAGE_DESCRIPTION.queue,
      estimated_sec: 90,
      dependsOn: ["strategy"],
    },
    {
      id: "memory",
      name: "Memory Indexer",
      description: STAGE_DESCRIPTION.memory,
      estimated_sec: 120,
      dependsOn: ["queue"],
    },
  ];
}

export function OpenClawShell() {
  const [status, setStatus] = useState<OpenClawStatusResponse | null>(null);
  const [runs, setRuns] = useState<OpenClawRecentRun[]>([]);
  const [stages, setStages] = useState<OpenClawStage[]>(buildStages());
  const [clients, setClients] = useState<OpenClawClientStatus[]>([]);
  const [queueImpact, setQueueImpact] = useState<OpenClawQueueImpact | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<TabKey>("runs");
  const [runningMode, setRunningMode] = useState<RunMode>("full");
  const [runningStage, setRunningStage] = useState<string>("learning");
  const [, startTransition] = useTransition();

  const refresh = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const [s, r, st, cl, qi] = await Promise.all([
        fetchJson<OpenClawStatusResponse>("/api/admin/openclaw-controller/status"),
        fetchJson<{ runs?: OpenClawRecentRun[] }>("/api/admin/openclaw-controller/recent-runs"),
        fetchJson<{ stages?: OpenClawStage[] }>("/api/admin/openclaw-controller/stages"),
        fetchJson<{ clients?: OpenClawClientStatus[] }>(
          "/api/admin/openclaw-controller/clients",
        ),
        fetchJson<OpenClawQueueImpact>("/api/admin/openclaw-controller/queue-impact"),
      ]);
      if (s) setStatus(s);
      if (r?.runs) setRuns(r.runs);
      if (st?.stages && Array.isArray(st.stages) && st.stages.length > 0) setStages(st.stages);
      if (cl?.clients) setClients(cl.clients);
      if (qi) setQueueImpact(qi);
    } finally {
      setLoading(false);
      if (!silent) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const interval = setInterval(() => refresh(true), 60_000);
    return () => clearInterval(interval);
  }, [refresh]);

  const runController = useCallback(
    (mode: RunMode, opts?: { stage?: string; dryRun?: boolean }) => {
      startTransition(async () => {
        const body: Record<string, unknown> = { mode };
        if (mode === "stage" && opts?.stage) {
          body.stage = opts.stage;
        }
        if (mode === "dry-run") {
          body.dryRun = true;
        }
        const res = await postJson<{
          ok?: boolean;
          message?: string;
          error?: string;
          mode?: string;
        }>("/api/admin/openclaw-controller/run", body);
        if (!res) {
          toast.error("Gagal trigger controller", {
            description: "Endpoint belum tersedia atau server offline.",
          });
          return;
        }
        if (res.error) {
          toast.error("Run gagal", { description: res.error });
          return;
        }
        toast.success(
          mode === "dry-run"
            ? "Dry-run dimulai"
            : mode === "stage"
              ? `Stage "${opts?.stage}" dimulai`
              : "Controller dijalankan",
          { description: res.message ?? "Cek tab Recent Runs untuk progress" },
        );
        setTimeout(() => refresh(true), 2000);
      });
    },
    [refresh],
  );

  const statusMeta = useMemo(() => describeStatus(status?.run), [status]);
  const lastRunAt = status?.run?.lastRun ?? null;
  const avgDur = status?.avg_duration_sec ?? 0;

  const tabs: Array<{ key: TabKey; label: string; emoji: string; count?: number }> = useMemo(
    () => [
      { key: "runs", label: "Recent Runs", emoji: "📜", count: runs.length || undefined },
      {
        key: "clients",
        label: "Per-Client Status",
        emoji: "👥",
        count: clients.length || undefined,
      },
      {
        key: "queue",
        label: "Queue Impact",
        emoji: "📤",
        count: queueImpact?.total_7d ?? undefined,
      },
      { key: "config", label: "Configuration", emoji: "⚙️" },
    ],
    [runs, clients, queueImpact],
  );

  const totalQueueImpact =
    queueImpact?.total_7d ??
    (queueImpact?.by_approval_status ?? []).reduce((acc, r) => acc + (r.count ?? 0), 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Brain className="size-3.5" />
            <span>System</span>
            <span className="text-border">/</span>
            <span>OpenClaw Controller</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            <span className="bg-gradient-to-r from-violet-500 via-fuchsia-500 to-cyan-500 bg-clip-text text-transparent">
              OpenClaw Controller
            </span>
          </h1>
          <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
            <StatusDot status={statusMeta.dot} size="sm" />
            <span>
              {lastRunAt
                ? `Last run ${statusMeta.label.toLowerCase()} · `
                : `${statusMeta.label} · `}
              <RelativeTime iso={lastRunAt} />
              {status?.total_runs != null && (
                <> · {status.total_runs.toLocaleString()} runs all-time</>
              )}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <AdminBadge tone="violet" label="EVERY 4H" icon={<Timer className="size-3" />} />
          <AdminBadge
            tone={statusMeta.tone}
            label={statusMeta.label.toUpperCase()}
            pulse={statusMeta.dot === "healthy"}
          />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => refresh()}
            disabled={refreshing}
          >
            {refreshing ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 size-3.5" />
            )}
            Refresh
          </Button>
        </div>
      </div>

      {/* Hero KPI */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
        <KpiCard
          tone={statusMeta.tone === "rose" ? "bad" : statusMeta.tone === "amber" ? "warn" : "ok"}
          label="Last Run"
          value={lastRunAt ? <RelativeTime iso={lastRunAt} /> : "Never"}
          icon={
            statusMeta.dot === "healthy" ? (
              <CheckCircle2 className="size-5" />
            ) : statusMeta.dot === "critical" ? (
              <AlertCircle className="size-5" />
            ) : (
              <CircleDot className="size-5" />
            )
          }
          sub={
            status?.run?.consecutiveFailures
              ? `${status.run.consecutiveFailures}× consecutive failure`
              : statusMeta.label
          }
          hint="Worker status from openclaw-controller"
        />
        <KpiCard
          tone="neutral"
          label="Total Runs"
          value={(status?.total_runs ?? 0).toLocaleString()}
          icon={<Activity className="size-5" />}
          sub="All-time"
          hint="Sejak controller pertama aktif"
        />
        <KpiCard
          tone="neutral"
          label="Avg Duration"
          value={formatDuration(avgDur)}
          icon={<Timer className="size-5" />}
          sub="Per full cycle"
          hint={
            status?.run?.duration_sec
              ? `Last: ${formatDuration(status.run.duration_sec)}`
              : "—"
          }
        />
        <KpiCard
          tone={(status?.queue_items_7d ?? 0) > 0 ? "ok" : "neutral"}
          label="Queue Items 7d"
          value={(status?.queue_items_7d ?? 0).toLocaleString()}
          icon={<Zap className="size-5" />}
          sub="Added by controller"
          hint="Lihat Queue Impact tab untuk breakdown"
        />
      </div>

      {/* Action Banner */}
      <Card className="border-violet-500/30 bg-gradient-to-br from-violet-500/8 via-fuchsia-500/5 to-transparent">
        <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white shadow-md shadow-violet-500/30">
              <Sparkles className="size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Run Controller Now</div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Manual trigger untuk orchestrasi 5-stage pipeline (learning → strategy → ads-loop → queue → memory).
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <ModeChip
                  active={runningMode === "full"}
                  onClick={() => setRunningMode("full")}
                  label="Full"
                  hint="Semua stage"
                />
                <ModeChip
                  active={runningMode === "dry-run"}
                  onClick={() => setRunningMode("dry-run")}
                  label="Dry-run"
                  hint="Snapshot only"
                />
                <ModeChip
                  active={runningMode === "stage"}
                  onClick={() => setRunningMode("stage")}
                  label="Specific stage"
                  hint="1 stage saja"
                />
                {runningMode === "stage" && (
                  <select
                    value={runningStage}
                    onChange={(e) => setRunningStage(e.target.value)}
                    className="h-7 rounded-md border border-input bg-background px-2 text-xs"
                    aria-label="Stage"
                  >
                    {stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          </div>
          <Button
            size="lg"
            className="bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white shadow-lg shadow-violet-500/30 hover:from-violet-600 hover:to-fuchsia-600"
            onClick={() =>
              runController(runningMode, { stage: runningStage, dryRun: runningMode === "dry-run" })
            }
            disabled={loading}
          >
            <PlayCircle className="mr-1.5 size-4" />
            Run {runningMode === "dry-run" ? "Dry-run" : runningMode === "stage" ? `Stage: ${runningStage}` : "Full"}
          </Button>
        </CardContent>
      </Card>

      {/* WORKFLOW GUIDE — 4-step summary */}
      <WorkflowGuide
        title="Cara kerja OpenClaw Controller"
        steps={[
          {
            emoji: "1",
            title: "Collect (Learning + Strategy)",
            description:
              "AI learning per client (skip jika data stale) lalu pipeline strategist generate snapshot + delegation queue.",
          },
          {
            emoji: "2",
            title: "Process (Ads Loop)",
            description:
              "Google Ads control loop: ads patrol → strategist batch → action runner. Bisa di-skip dengan flag --skip-ads-loop.",
          },
          {
            emoji: "3",
            title: "Approve (Queue Dispatch)",
            description:
              "Process approved strategy_action_queue items. Items dari controller masuk tab 'human' atau 'worker' queue.",
          },
          {
            emoji: "4",
            title: "Apply (Memory Indexer)",
            description:
              "Memory indexer sync setelah main execution. Output dipakai untuk rekomendasi cycle berikutnya.",
          },
        ]}
        tips={[
          "Cron `openclaw-controller` jalan setiap 4 jam (00, 04, 08, 12, 16, 20 WIB). Manual trigger hanya untuk debug atau recovery.",
          "Partial fail = ada client yang learning/strategy gagal tapi sistem lain aman. Cek tab Recent Runs untuk detail.",
          "Queue Impact 7d = berapa strategy_action_queue items berasal dari controller. Helpful untuk audit konsistensi output.",
        ]}
        defaultOpen
      />

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "flex items-center gap-2 px-4 py-2 text-sm font-medium transition-colors border-b-2",
              tab === t.key
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <span>{t.label}</span>
            {t.count != null && (
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-muted-foreground">
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === "runs" && <RecentRunsTab runs={runs} loading={loading} />}
      {tab === "clients" && <ClientsTab clients={clients} loading={loading} />}
      {tab === "queue" && (
        <QueueImpactTab impact={queueImpact} totalFallback={totalQueueImpact} loading={loading} />
      )}
      {tab === "config" && (
        <ConfigurationTab
          config={status?.config}
          stages={stages}
          lastRun={status?.run ?? null}
          loading={loading}
        />
      )}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  Sub-components                                                            */
/* ────────────────────────────────────────────────────────────────────────── */

function KpiCard({
  label,
  value,
  icon,
  sub,
  hint,
  tone = "neutral",
}: {
  label: string;
  value: React.ReactNode;
  icon: React.ReactNode;
  sub?: React.ReactNode;
  hint?: React.ReactNode;
  tone?: "ok" | "warn" | "bad" | "neutral";
}) {
  const toneClass = {
    ok: "border-success/30 bg-success/5",
    warn: "border-warning/40 bg-warning/5",
    bad: "border-destructive/40 bg-destructive/5",
    neutral: "border-border bg-card",
  }[tone];
  const valueClass = {
    ok: "text-success",
    warn: "text-warning",
    bad: "text-destructive",
    neutral: "text-foreground",
  }[tone];
  return (
    <Card className={cn("p-3 sm:p-5 transition-all hover:shadow-md", toneClass)}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {label}
          </div>
          <div className={cn("text-xl font-bold tabular-nums leading-none sm:text-2xl", valueClass)}>
            {value}
          </div>
          {sub && <div className="text-xs font-medium text-foreground/80">{sub}</div>}
          {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
        </div>
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground sm:size-10">
          {icon}
        </div>
      </div>
    </Card>
  );
}

function ModeChip({
  active,
  onClick,
  label,
  hint,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  hint?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={hint}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors",
        active
          ? "border-violet-500/50 bg-violet-500/10 text-violet-700 dark:text-violet-300"
          : "border-border bg-card text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

function RecentRunsTab({ runs, loading }: { runs: OpenClawRecentRun[]; loading: boolean }) {
  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Loading recent runs…
        </CardContent>
      </Card>
    );
  }
  if (runs.length === 0) {
    return (
      <Card>
        <CardContent className="p-6 text-center">
          <History className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">Belum ada recent runs</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Endpoint <code>/api/admin/openclaw-controller/recent-runs</code> akan mengembalikan data histori.
          </p>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base font-semibold">
          <History className="size-4" />
          Recent Runs Timeline
        </CardTitle>
        <CardDescription>Riwayat eksekusi controller terbaru (top {runs.length})</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <ol className="relative ml-6 space-y-3 border-l border-border/60 p-4">
          {runs.map((r, i) => {
            const statusTone =
              r.status === "success" || r.status === "ok"
                ? "emerald"
                : r.status === "partial-failed" || r.status === "warning"
                  ? "amber"
                  : r.status === "failed" || r.status === "error"
                    ? "rose"
                    : "slate";
            return (
              <li key={r.id ?? i} className="relative pl-4">
                <span
                  className={cn(
                    "absolute -left-[7px] top-1 size-3 rounded-full border-2 border-background",
                    statusTone === "emerald" && "bg-emerald-500",
                    statusTone === "amber" && "bg-amber-500",
                    statusTone === "rose" && "bg-rose-500",
                    statusTone === "slate" && "bg-slate-400",
                  )}
                />
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <AdminBadge tone={statusTone} label={r.status} />
                      <AdminBadge tone="slate" label={r.mode} />
                      {r.system_errors?.length > 0 && (
                        <AdminBadge
                          tone="rose"
                          label={`${r.system_errors.length} sys err`}
                        />
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      <RelativeTime iso={r.started_at} /> ·{" "}
                      {r.clients_total ?? 0} clients ·{" "}
                      {r.clients_ok ?? 0} ok · {r.clients_partial_failed ?? 0} partial
                    </p>
                  </div>
                  <div className="text-xs font-mono text-muted-foreground">
                    {formatDuration(r.duration_ms ? r.duration_ms / 1000 : null)}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}

function ClientsTab({
  clients,
  loading,
}: {
  clients: OpenClawClientStatus[];
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <Card key={i} className="p-4">
            <div className="space-y-2">
              <div className="h-4 w-32 animate-pulse rounded bg-muted" />
              <div className="h-3 w-20 animate-pulse rounded bg-muted" />
              <div className="h-3 w-24 animate-pulse rounded bg-muted" />
            </div>
          </Card>
        ))}
      </div>
    );
  }
  if (clients.length === 0) {
    return (
      <Card>
        <CardContent className="p-6 text-center">
          <Users className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">Belum ada data per-client</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Endpoint <code>/api/admin/openclaw-controller/clients</code> akan mengembalikan per-client summary.
          </p>
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
      {clients.map((c) => (
        <Card key={c.client_id} className="p-4 transition-all hover:shadow-md">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{c.client_name}</div>
              <div className="text-xs text-muted-foreground">{c.client_id}</div>
            </div>
            <AdminBadge tone="violet" label={`${c.queue_items_added_30d ?? 0} / 30d`} />
          </div>
          <div className="mt-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1 text-muted-foreground">
                <Brain className="size-3" /> Learning
              </span>
              <RelativeTime iso={c.last_ai_learning_at} />
            </div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1 text-muted-foreground">
                <Layers className="size-3" /> Strategy
              </span>
              <RelativeTime iso={c.last_strategy_at} />
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}

function QueueImpactTab({
  impact,
  totalFallback,
  loading,
}: {
  impact: OpenClawQueueImpact | null;
  totalFallback: number;
  loading: boolean;
}) {
  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Loading queue impact…
        </CardContent>
      </Card>
    );
  }
  if (!impact) {
    return (
      <Card>
        <CardContent className="p-6 text-center">
          <Zap className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">Queue Impact belum tersedia</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Endpoint <code>/api/admin/openclaw-controller/queue-impact</code> akan mengembalikan breakdown.
          </p>
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Zap className="size-4 text-violet-500" />
            Total 7d
          </CardTitle>
          <CardDescription>Strategy actions yang masuk queue dari controller</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="text-3xl font-bold tabular-nums">
            {(impact.total_7d ?? totalFallback).toLocaleString()}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Cpu className="size-4 text-blue-500" />
            By Queue Type
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5">
          {(impact.by_type ?? []).length === 0 && (
            <p className="text-xs text-muted-foreground">No data</p>
          )}
          {(impact.by_type ?? []).map((row) => (
            <div
              key={row.queue_type}
              className="flex items-center justify-between text-sm"
            >
              <AdminBadge tone="blue" label={row.queue_type} />
              <span className="font-mono font-semibold tabular-nums">{row.count}</span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Layers className="size-4 text-emerald-500" />
            By Action Area
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5">
          {(impact.by_action_area ?? []).length === 0 && (
            <p className="text-xs text-muted-foreground">No data</p>
          )}
          {(impact.by_action_area ?? []).map((row) => (
            <div
              key={row.action_area}
              className="flex items-center justify-between text-sm"
            >
              <AdminBadge tone="emerald" label={row.action_area} />
              <span className="font-mono font-semibold tabular-nums">{row.count}</span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="md:col-span-3">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <CheckCircle2 className="size-4 text-amber-500" />
            By Approval Status
          </CardTitle>
          <CardDescription>
            Items dari controller yang sudah / belum di-approve Boss
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(impact.by_approval_status ?? []).map((row) => {
              const tone =
                row.approval_status === "approved"
                  ? "emerald"
                  : row.approval_status === "pending"
                    ? "amber"
                    : "rose";
              return (
                <div
                  key={row.approval_status}
                  className="flex items-center justify-between rounded-md border border-border/60 bg-muted/30 px-3 py-2"
                >
                  <AdminBadge tone={tone} label={row.approval_status} />
                  <span className="text-lg font-bold tabular-nums">{row.count}</span>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ConfigurationTab({
  config: cfg,
  stages,
  lastRun,
  loading,
}: {
  config?: OpenClawStatusResponse["config"];
  stages: OpenClawStage[];
  lastRun: OpenClawRun | null;
  loading: boolean;
}) {
  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Loading configuration…
        </CardContent>
      </Card>
    );
  }
  const schedule = cfg?.schedule ?? "0 */4 * * *";
  const enabled = cfg?.enabled ?? true;
  const flags = cfg?.flags ?? {};
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Settings className="size-4" />
            Cron Schedule
          </CardTitle>
          <CardDescription>Kapan controller auto-run</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="rounded-md border border-border/60 bg-muted/30 p-3">
            <div className="flex items-center justify-between">
              <code className="text-sm font-mono">{schedule}</code>
              <AdminBadge tone={enabled ? "emerald" : "rose"} label={enabled ? "ENABLED" : "DISABLED"} />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {schedule === "0 */4 * * *"
                ? "Every 4 hours (00:00, 04:00, 08:00, 12:00, 16:00, 20:00 WIB)"
                : schedule}
            </p>
          </div>
          <div className="flex items-start gap-2 rounded-md border border-border/40 bg-card p-3 text-xs text-muted-foreground">
            <Clock className="mt-0.5 size-3.5 shrink-0" />
            <span>
              Next expected run dalam &lt; 4 jam dari last run. Last run:{" "}
              <RelativeTime iso={lastRun?.lastRun ?? null} />
            </span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <TrendingUp className="size-4" />
            Stage Flags
          </CardTitle>
          <CardDescription>Skip flag per stage (dari config atau CLI)</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {stages.map((s) => {
            const flagKey = `skip_${s.id}`;
            const skip = Boolean(flags[flagKey]);
            return (
              <div
                key={s.id}
                className="flex items-center justify-between rounded-md border border-border/60 bg-muted/30 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{s.name}</span>
                    <code className="text-[10px] text-muted-foreground">--{flagKey.replace("_", "-")}</code>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    ETA {formatDuration(s.estimated_sec)} · depends on{" "}
                    {s.dependsOn.length === 0 ? "—" : s.dependsOn.join(", ")}
                  </div>
                </div>
                <AdminBadge
                  tone={skip ? "rose" : "emerald"}
                  label={skip ? "SKIP" : "RUN"}
                />
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card className="md:col-span-2">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Database className="size-4" />
            Stage Pipeline (DAG)
          </CardTitle>
          <CardDescription>
            Urutan eksekusi 5-stage orchestrator. Stages dengan dependsOn hanya jalan setelah dependency selesai.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-center gap-2">
            {stages.map((s, i) => {
              const meta = STAGE_META[s.id] ?? {
                label: s.name,
                emoji: "•",
                tone: "slate" as const,
              };
              return (
                <div key={s.id} className="flex items-center gap-2">
                  <div
                    className={cn(
                      "flex items-center gap-2 rounded-md border px-3 py-1.5",
                      meta.tone === "violet" && "border-violet-500/40 bg-violet-500/10",
                      meta.tone === "blue" && "border-blue-500/40 bg-blue-500/10",
                      meta.tone === "amber" && "border-amber-500/40 bg-amber-500/10",
                      meta.tone === "emerald" && "border-emerald-500/40 bg-emerald-500/10",
                      meta.tone === "rose" && "border-rose-500/40 bg-rose-500/10",
                    )}
                  >
                    <span className="text-sm">{meta.emoji}</span>
                    <span className="text-sm font-medium">{meta.label}</span>
                    <span className="text-[10px] text-muted-foreground">
                      {formatDuration(s.estimated_sec)}
                    </span>
                  </div>
                  {i < stages.length - 1 && (
                    <ArrowRight className="size-3 text-muted-foreground" />
                  )}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}