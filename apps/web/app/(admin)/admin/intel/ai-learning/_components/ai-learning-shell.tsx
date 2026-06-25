"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Brain,
  FlaskConical,
  Search,
  Play,
  Loader2,
  Sparkles,
  Cpu,
  Database,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RotateCcw,
  Layers,
  Activity,
  Clock,
  Server,
  Network,
  ArrowRight,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { BorderBeam } from "@/components/ui/magic/border-beam";
import { NumberTicker } from "@/components/ui/magic/number-ticker";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import { PageHeader } from "@/components/admin/page-header";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { HeroKpi } from "@/components/admin/hero-kpi";
import { AdminBadge, StatusDot } from "@/components/admin";
import { PageWrapper, MotionCard, StaggerList, StaggerItem } from "@/components/admin/motion";
import { ProgressBarWithLabel } from "@/components/admin/v3-extras";
import { RelativeTime } from "@/components/admin";
import { clientFetch } from "@/lib/api/client";
import { toast } from "sonner";
import type {
  AILearningStatusResponse,
  AIResearchResponse,
  AILearningJob,
  AIResearchJob,
} from "@/lib/api/ai-learning-types";

type TabKey = "queue" | "completed" | "patterns" | "failed" | "perClient";

type Pattern = {
  id?: string | number;
  name?: string;
  pattern_name?: string;
  title?: string;
  description?: string;
  division?: string;
  winRate?: number;
  win_rate?: number;
  applicationCount?: number;
  application_count?: number;
  confidence?: number;
  status?: string;
  evidence?: string;
};

interface Props {
  learning: AILearningStatusResponse | null;
  research: AIResearchResponse | null;
  patterns: Pattern[];
  clients: { client_id: string; nama: string }[];
}

const TAB_META: Record<TabKey, { label: string; icon: any; tone: string }> = {
  queue: { label: "Job Queue", icon: Server, tone: "from-blue-500/15" },
  completed: { label: "Completed", icon: CheckCircle2, tone: "from-emerald-500/15" },
  patterns: { label: "Patterns", icon: Layers, tone: "from-violet-500/15" },
  failed: { label: "Failed", icon: XCircle, tone: "from-rose-500/15" },
  perClient: { label: "Per-Client", icon: Network, tone: "from-amber-500/15" },
};

function statusTone(status: string | undefined): "emerald" | "blue" | "amber" | "red" | "slate" {
  if (!status) return "slate";
  const s = status.toLowerCase();
  if (s === "completed" || s === "done" || s === "success") return "emerald";
  if (s === "running" || s === "executing") return "blue";
  if (s === "pending" || s === "queued") return "amber";
  if (s === "failed" || s === "dead_letter" || s === "error") return "red";
  return "slate";
}

function statusDotStatus(status: string | undefined): "healthy" | "warning" | "critical" | "idle" {
  if (!status) return "idle";
  const s = status.toLowerCase();
  if (s === "completed" || s === "done" || s === "success") return "healthy";
  if (s === "running" || s === "executing") return "idle";
  if (s === "pending" || s === "queued") return "warning";
  if (s === "failed" || s === "dead_letter" || s === "error") return "critical";
  return "idle";
}

export function AILearningShell({ learning, research, patterns, clients }: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("queue");
  const [search, setSearch] = useState("");
  const [clientFilter, setClientFilter] = useState<string>("all");
  const [isPending, startTransition] = useTransition();
  const [triggering, setTriggering] = useState<string | null>(null);

  const stats = learning?.stats;
  const totalJobs = stats?.total_jobs ?? 0;
  const runningNow = stats?.running ?? 0;
  const lastJobAt = stats?.last_job_at ?? null;
  const successRate =
    totalJobs > 0
      ? Math.round(((stats?.completed ?? 0) / totalJobs) * 100)
      : 0;

  const pendingJobs = useMemo(
    () => (learning?.jobs ?? []).filter((j) => ["pending", "queued"].includes((j.status ?? "").toLowerCase())),
    [learning]
  );
  const runningJobs = useMemo(
    () => (learning?.jobs ?? []).filter((j) => ["running", "executing"].includes((j.status ?? "").toLowerCase())),
    [learning]
  );
  const completedJobs = useMemo(
    () => (learning?.jobs ?? []).filter((j) => ["completed", "done", "success"].includes((j.status ?? "").toLowerCase())),
    [learning]
  );
  const failedJobs = useMemo(
    () => (learning?.jobs ?? []).filter((j) => ["failed", "dead_letter", "error"].includes((j.status ?? "").toLowerCase())),
    [learning]
  );

  const perClientCounts = useMemo(() => {
    const map: Record<string, { total: number; completed: number; failed: number; running: number; last: string | null }> = {};
    for (const c of clients) map[c.client_id] = { total: 0, completed: 0, failed: 0, running: 0, last: null };
    for (const j of learning?.jobs ?? []) {
      if (!map[j.client_id]) map[j.client_id] = { total: 0, completed: 0, failed: 0, running: 0, last: null };
      const e = map[j.client_id];
      e.total += 1;
      const s = (j.status ?? "").toLowerCase();
      if (s === "completed" || s === "done" || s === "success") e.completed += 1;
      else if (s === "failed" || s === "dead_letter") e.failed += 1;
      else if (s === "running" || s === "executing") e.running += 1;
      if (!e.last || (j.created_at && j.created_at > e.last)) e.last = j.created_at;
    }
    return map;
  }, [learning, clients]);

  function handleTrigger(clientId: string) {
    if (!clientId) return;
    setTriggering(clientId);
    startTransition(async () => {
      try {
        const res = await clientFetch<any>(`/api/admin/learning/trigger/${encodeURIComponent(clientId)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        const data = await res.json();
        if (data?.success || data?.ok) {
          toast.success(`Learning job triggered for ${clientId}`);
          router.refresh();
        } else {
          toast.error(data?.error || "Trigger failed");
        }
      } catch (e: any) {
        toast.error(e?.message || "Trigger failed");
      } finally {
        setTriggering(null);
      }
    });
  }

  const status =
    totalJobs > 0
      ? `🟢 ${stats?.completed ?? 0}/${totalJobs} jobs completed · ${runningNow} running`
      : "Belum ada AI learning job";

  return (
    <PageWrapper>
      <div className="space-y-5">
        <PageHeader
          title="AI Learning Engine"
          description={status}
          breadcrumbs={[
            { label: "Dashboard", href: "/admin/dashboard" },
            { label: "Intel", href: "/admin/intel" },
            { label: "AI Learning" },
          ]}
          actions={
            <div className="flex items-center gap-2">
              <select
                value={clientFilter}
                onChange={(e) => setClientFilter(e.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="all">All Clients</option>
                {clients.map((c) => (
                  <option key={c.client_id} value={c.client_id}>
                    {c.nama}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                onClick={() => handleTrigger(clientFilter === "all" ? clients[0]?.client_id ?? "" : clientFilter)}
                disabled={isPending || triggering !== null || clients.length === 0}
                className="h-8 gap-1.5 bg-gradient-to-br from-violet-500 to-fuchsia-600 text-white shadow-lg shadow-violet-500/20 hover:shadow-violet-500/40"
              >
                {triggering ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Play className="size-3.5 fill-current" />
                )}
                {triggering ? "Triggering..." : clientFilter === "all" ? "Trigger Learning" : `Trigger ${clientFilter}`}
              </Button>
            </div>
          }
        />

        <WorkflowGuide
          title="Cara kerja AI Learning Engine"
          steps={[
            {
              emoji: "1",
              title: "Data Collection",
              description: "Cron harian kumpulkan data Ads, SEO, GA4, Meta → signal_features table.",
            },
            {
              emoji: "2",
              title: "Analysis (Gemini)",
              description: "Engine kirim context ke Gemini API → identifikasi patterns & rekomendasi per client.",
            },
            {
              emoji: "3",
              title: "Pattern Detection",
              description: "Pattern yang muncul ≥ 3× dengan confidence ≥ 0.7 disimpan ke strategy_patterns.",
            },
            {
              emoji: "4",
              title: "Memory Storage",
              description: "Patterns masuk playbook_bank → dipakai strategist agent untuk rekomendasi.",
            },
          ]}
          tips={[
            "Cron default 03:00 daily. Manual trigger hanya untuk urgent (campaign launch, dsb).",
            "Success rate < 85% = cek data freshness & API quota. Failed job biasanya data issue.",
            "Patterns akan dipakai Strategy Brain untuk bikin recommendation otomatis.",
          ]}
          defaultOpen
        />

        <BlurFade delay={0.1} inView>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <HeroKpi
            label="Total Jobs"
            value={totalJobs}
            icon={<Brain className="size-5" />}
            sub={`${stats?.completed ?? 0} completed · ${stats?.pending ?? 0} pending`}
            hint="All-time learning jobs"
            tone="neutral"
            variant="hero"
          />
          <HeroKpi
            label="Running Now"
            value={runningNow}
            icon={<Cpu className="size-5" />}
            sub={runningNow > 0 ? "Engine is busy" : "Idle"}
            hint="Live jobs in progress"
            tone={runningNow > 0 ? "warn" : "ok"}
            variant="hero"
          />
          <HeroKpi
            label="Last Job"
            value={lastJobAt ? <RelativeTime iso={lastJobAt} /> : "—"}
            icon={<Clock className="size-5" />}
            sub={lastJobAt ? "Most recent run" : "No runs yet"}
            hint="Cron: 0 3 * * * (03:00 daily)"
            tone="neutral"
            variant="hero"
          />
          <HeroKpi
            label="Success Rate"
            value={`${successRate}%`}
            icon={<Activity className="size-5" />}
            sub={
              <>
                <span className="text-emerald-600 dark:text-emerald-400">{stats?.completed ?? 0} ok</span>
                {" · "}
                <span className="text-rose-600 dark:text-rose-400">{stats?.failed ?? 0} failed</span>
              </>
            }
            hint="Target ≥ 85% untuk stabil"
            tone={successRate >= 85 ? "ok" : successRate >= 60 ? "warn" : "bad"}
            variant="hero"
          />
        </div>
        </BlurFade>

        <MagicCard className="border-border/60 bg-gradient-to-br from-card via-card to-muted/20">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(["queue", "completed", "patterns", "failed", "perClient"] as TabKey[]).map((k) => {
                  const meta = TAB_META[k];
                  const Icon = meta.icon;
                  const active = tab === k;
                  const count =
                    k === "queue"
                      ? pendingJobs.length + runningJobs.length
                      : k === "completed"
                      ? completedJobs.length
                      : k === "patterns"
                      ? patterns.length
                      : k === "failed"
                      ? failedJobs.length
                      : clients.length;
                  return (
                    <button
                      key={k}
                      onClick={() => setTab(k)}
                      className={`relative flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all ${
                        active
                          ? "border-violet-500/50 bg-gradient-to-br from-violet-500/15 via-violet-500/5 to-transparent text-violet-700 dark:text-violet-300 shadow-sm shadow-violet-500/20"
                          : "border-border/60 bg-background text-muted-foreground hover:border-violet-500/30 hover:text-foreground"
                      }`}
                    >
                      <Icon className="size-3.5" />
                      {meta.label}
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                          active ? "bg-violet-500/30 text-violet-800 dark:text-violet-200" : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
              {tab !== "patterns" && tab !== "perClient" && (
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter client_id…"
                    className="h-8 w-56 pl-7 text-xs"
                  />
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <AnimatePresence mode="wait">
              <motion.div
                key={tab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18 }}
              >
                {tab === "queue" && (
                  <JobQueueList pending={pendingJobs} running={runningJobs} filter={search} />
                )}
                {tab === "completed" && (
                  <CompletedList jobs={completedJobs} filter={search} />
                )}
                {tab === "patterns" && <PatternsList patterns={patterns} />}
                {tab === "failed" && (
                  <FailedList jobs={failedJobs} filter={search} onRetry={(id) => handleTrigger(id)} />
                )}
                {tab === "perClient" && (
                  <PerClientList clients={clients} counts={perClientCounts} onTrigger={handleTrigger} triggering={triggering} />
                )}
              </motion.div>
            </AnimatePresence>
          </CardContent>
        </MagicCard>
      </div>
    </PageWrapper>
  );
}

function filterJobs(jobs: AILearningJob[], filter: string): AILearningJob[] {
  return jobs.filter((j) => (filter ? j.client_id.toLowerCase().includes(filter.toLowerCase()) : true));
}

function JobQueueList({ pending, running, filter }: { pending: AILearningJob[]; running: AILearningJob[]; filter: string }) {
  const all = [...running, ...pending];
  const filtered = filterJobs(all, filter);

  if (filtered.length === 0) {
    return <EmptyHint emoji="✅" title="Antrian kosong" desc="Tidak ada pending/running jobs." />;
  }

  return (
    <StaggerList className="space-y-2">
      {filtered.map((j, i) => {
        const isRunning = (j.status ?? "").toLowerCase() === "running" || (j.status ?? "").toLowerCase() === "executing";
        const progress = typeof j.progress === "number" ? j.progress : isRunning ? 50 : 0;
        return (
          <StaggerItem key={i}>
            <MagicCard className="flex items-center gap-3 rounded-lg border border-border/60 bg-background p-3 transition-all hover:border-violet-500/40 hover:shadow-md">
              <StatusDot status={statusDotStatus(j.status)} size="lg" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold">{j.client_id}</span>
                  <AdminBadge label={j.status ?? "—"} tone={statusTone(j.status)} pulse={isRunning} />
                  {j.triggered_by && (
                    <span className="text-[10px] text-muted-foreground">by {j.triggered_by}</span>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-3">
                  <div className="flex-1">
                    <ProgressBarWithLabel value={progress} max={100} tone={isRunning ? "primary" : "warning"} />
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-[11px] text-muted-foreground">
                      Step: <span className="text-foreground">{j.current_step ?? "—"}</span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="shrink-0 text-right text-[10px] text-muted-foreground">
                <RelativeTime iso={j.created_at} />
              </div>
            </MagicCard>
          </StaggerItem>
        );
      })}
    </StaggerList>
  );
}

function CompletedList({ jobs, filter }: { jobs: AILearningJob[]; filter: string }) {
  const filtered = filterJobs(jobs, filter);
  if (filtered.length === 0) {
    return <EmptyHint emoji="📦" title="Belum ada completed jobs" desc="Engine belum selesai memproses job apapun." />;
  }
  return (
    <StaggerList className="space-y-2">
      {filtered.slice(0, 30).map((j, i) => (
        <StaggerItem key={i}>
          <MagicCard className="rounded-lg border border-emerald-500/20 bg-gradient-to-br from-emerald-500/5 via-transparent to-transparent p-3 transition-all hover:border-emerald-500/40 hover:shadow-md">
            <div className="flex items-start gap-3">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                <CheckCircle2 className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold">{j.client_id}</span>
                  <AdminBadge label={j.status ?? "completed"} tone="emerald" />
                  <span className="text-[10px] text-muted-foreground">
                    took {duration(j.started_at, j.completed_at)}
                  </span>
                </div>
                {j.result_summary && (
                  <p className="mt-1 line-clamp-2 text-xs text-foreground/80">{j.result_summary}</p>
                )}
              </div>
              <div className="shrink-0 text-right text-[10px] text-muted-foreground">
                {j.completed_at ? <RelativeTime iso={j.completed_at} /> : "—"}
              </div>
            </div>
          </MagicCard>
        </StaggerItem>
      ))}
    </StaggerList>
  );
}

function FailedList({ jobs, filter, onRetry }: { jobs: AILearningJob[]; filter: string; onRetry: (id: string) => void }) {
  const filtered = filterJobs(jobs, filter);
  if (filtered.length === 0) {
    return <EmptyHint emoji="🛡️" title="Tidak ada failed job" desc="All clear — engine stabil." />;
  }
  return (
    <StaggerList className="space-y-2">
      {filtered.slice(0, 30).map((j, i) => (
        <StaggerItem key={i}>
          <MagicCard className="rounded-lg border border-rose-500/30 bg-gradient-to-br from-rose-500/5 via-transparent to-transparent p-3 transition-all hover:border-rose-500/50 hover:shadow-md">
            <div className="flex items-start gap-3">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-300">
                <AlertTriangle className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold">{j.client_id}</span>
                  <AdminBadge label={j.status ?? "failed"} tone="red" pulse />
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  Step: <span className="text-foreground">{j.current_step ?? "—"}</span>
                </div>
                {j.error && (
                  <pre className="mt-1.5 max-h-24 overflow-auto rounded bg-rose-500/10 p-2 font-mono text-[11px] text-rose-700 dark:text-rose-300">
                    {j.error}
                  </pre>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <div className="text-[10px] text-muted-foreground">
                  {j.created_at ? <RelativeTime iso={j.created_at} /> : "—"}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 gap-1 border-rose-500/40 px-2 text-[10px] text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
                  onClick={() => onRetry(j.client_id)}
                >
                  <RotateCcw className="size-3" /> Retry
                </Button>
              </div>
            </div>
          </MagicCard>
        </StaggerItem>
      ))}
    </StaggerList>
  );
}

function PatternsList({ patterns }: { patterns: Pattern[] }) {
  if (patterns.length === 0) {
    return <EmptyHint emoji="🧬" title="Belum ada patterns" desc="Engine belum mendeteksi patterns yang lolos threshold." />;
  }
  return (
    <StaggerList className="grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-3">
      {patterns.slice(0, 30).map((p, i) => {
        const name = p.name ?? p.pattern_name ?? p.title ?? `Pattern #${p.id ?? i}`;
        const wr = (p.winRate ?? p.win_rate ?? 0) * (p.winRate && p.winRate <= 1 ? 100 : 1);
        const apps = p.applicationCount ?? p.application_count ?? 0;
        const conf = p.confidence ?? 0;
        return (
          <StaggerItem key={p.id ?? i}>
            <MagicCard className="h-full rounded-lg border border-violet-500/20 bg-gradient-to-br from-violet-500/5 via-transparent to-transparent p-3 transition-all hover:border-violet-500/40 hover:shadow-md">
              <div className="flex items-start gap-2">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-300">
                  <Layers className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold">{name}</div>
                  {p.division && (
                    <span className="mt-0.5 inline-block text-[10px] text-muted-foreground">
                      {p.division}
                    </span>
                  )}
                </div>
              </div>
              {p.description && (
                <p className="mt-2 line-clamp-3 text-[11px] text-foreground/80">{p.description}</p>
              )}
              <div className="mt-3 space-y-2">
                <div>
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                    <span>Win rate</span>
                    <span className="font-bold tabular-nums text-foreground">{wr.toFixed(0)}%</span>
                  </div>
                  <ProgressBarWithLabel value={wr} max={100} tone={wr >= 70 ? "success" : wr >= 40 ? "warning" : "danger"} />
                </div>
                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>Applications</span>
                  <span className="font-bold tabular-nums text-foreground">{apps}</span>
                </div>
                {conf > 0 && (
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                    <span>Confidence</span>
                    <span className="font-bold tabular-nums text-foreground">{(conf * 100).toFixed(0)}%</span>
                  </div>
                )}
              </div>
              {p.status && (
                <div className="mt-2">
                  <AdminBadge
                    label={p.status}
                    tone={p.status === "winning" ? "emerald" : p.status === "failed" ? "red" : "slate"}
                  />
                </div>
              )}
            </MagicCard>
          </StaggerItem>
        );
      })}
    </StaggerList>
  );
}

function PerClientList({
  clients,
  counts,
  onTrigger,
  triggering,
}: {
  clients: { client_id: string; nama: string }[];
  counts: Record<string, { total: number; completed: number; failed: number; running: number; last: string | null }>;
  onTrigger: (id: string) => void;
  triggering: string | null;
}) {
  return (
    <StaggerList className="grid grid-cols-1 gap-2 md:grid-cols-2">
      {clients.map((c) => {
        const s = counts[c.client_id] ?? { total: 0, completed: 0, failed: 0, running: 0, last: null };
        const sr = s.total > 0 ? Math.round((s.completed / s.total) * 100) : 0;
        return (
          <StaggerItem key={c.client_id}>
            <MagicCard className="rounded-lg border border-border/60 bg-gradient-to-br from-card via-card to-muted/20 p-3 transition-all hover:border-violet-500/40 hover:shadow-md">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">{c.nama}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-[10px] text-muted-foreground">
                    <span className="font-mono">{c.client_id}</span>
                    {s.last && (
                      <>
                        <ArrowRight className="size-2.5" />
                        <span>last <RelativeTime iso={s.last} /></span>
                      </>
                    )}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 text-xs"
                  onClick={() => onTrigger(c.client_id)}
                  disabled={triggering === c.client_id}
                >
                  {triggering === c.client_id ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : (
                    <Play className="size-3 fill-current" />
                  )}
                  {triggering === c.client_id ? "..." : "Trigger"}
                </Button>
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2">
                <PerClientStat label="Total" value={s.total} tone="slate" />
                <PerClientStat label="Done" value={s.completed} tone="emerald" />
                <PerClientStat label="Run" value={s.running} tone={s.running > 0 ? "blue" : "slate"} />
                <PerClientStat label="Fail" value={s.failed} tone={s.failed > 0 ? "red" : "slate"} />
              </div>
              <div className="mt-2">
                <ProgressBarWithLabel value={sr} max={100} tone={sr >= 85 ? "success" : sr >= 60 ? "warning" : "danger"} />
              </div>
            </MagicCard>
          </StaggerItem>
        );
      })}
    </StaggerList>
  );
}

function PerClientStat({ label, value, tone }: { label: string; value: number; tone: "emerald" | "blue" | "red" | "slate" }) {
  const colors: Record<string, string> = {
    emerald: "text-emerald-700 dark:text-emerald-300 bg-emerald-500/10",
    blue: "text-blue-700 dark:text-blue-300 bg-blue-500/10",
    red: "text-rose-700 dark:text-rose-300 bg-rose-500/10",
    slate: "text-muted-foreground bg-muted/40",
  };
  return (
    <div className={`rounded-md ${colors[tone]} px-2 py-1 text-center`}>
      <div className="text-[9px] font-bold uppercase tracking-wider opacity-80">{label}</div>
      <div className="text-base font-bold tabular-nums">{value}</div>
    </div>
  );
}

function EmptyHint({ emoji, title, desc }: { emoji: string; title: string; desc: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-muted/20 p-12 text-center">
      <div className="text-4xl">{emoji}</div>
      <h3 className="font-semibold">{title}</h3>
      <p className="max-w-md text-sm text-muted-foreground">{desc}</p>
    </div>
  );
}

function duration(start?: string | null, end?: string | null): string {
  if (!start || !end) return "—";
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}