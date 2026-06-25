"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Target,
  Clock,
  CheckCircle2,
  BarChart3,
  Brain,
  GitCompare,
  Sparkles,
  Activity,
  Undo2,
  RefreshCw,
  Layers,
  Loader2,
  Zap,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { BorderBeam } from "@/components/ui/magic/border-beam";
import { NumberTicker } from "@/components/ui/magic/number-ticker";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import { HeroKpi, SectionHeader, RelativeTime, EmptyState, useToast } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import {
  applyStrategyInsight,
  executeRollback,
  forceSheetRetry,
  getStrategyCompareByIds,
} from "@/lib/api/admin";
import { cn } from "@/lib/utils";
import type {
  ClientStrategy,
  StrategyRecommendation,
  StrategyAuditLog,
  StrategySummary,
  StrategyTimelineResponse,
  StrategyHistoryResponse,
  StrategyDeepInsightsResponse,
  StrategyRollbackJobsResponse,
  StrategySheetPendingResponse,
  StrategyScoringRunsResponse,
  StrategyAuditLogResponse,
  StrategyComparePairResponse,
  ClientRowBasic,
} from "@/lib/api/types";

interface StrategyShellProps {
  clientStrategies: ClientStrategy[];
  recommendations: StrategyRecommendation[];
  auditLog: StrategyAuditLog[];
  summary: StrategySummary;
  timestamp: string;
  initialClientId: string;
  initialEventType: string;
  history: StrategyHistoryResponse | null;
  timeline: StrategyTimelineResponse | null;
  auditLogDeep: StrategyAuditLogResponse | null;
  scoringRuns: StrategyScoringRunsResponse | null;
  deepInsights: StrategyDeepInsightsResponse | null;
  rollbackJobs: StrategyRollbackJobsResponse | null;
  sheetPending: StrategySheetPendingResponse | null;
  clients: ClientRowBasic[];
}

type TabKey = "timeline" | "compare" | "insights" | "audit" | "rollback";

const TABS: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: "timeline", label: "Timeline", icon: Layers },
  { key: "compare", label: "Compare", icon: GitCompare },
  { key: "insights", label: "Deep Insights", icon: Sparkles },
  { key: "audit", label: "Audit Log", icon: Activity },
  { key: "rollback", label: "Rollback Jobs", icon: Undo2 },
];

function StatusBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    proposed: "bg-slate-500/10 text-slate-700 dark:text-slate-400",
    pending: "bg-warning/15 text-warning",
    approved: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
    running: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-400",
    executing: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-400",
    delegated: "bg-violet-500/10 text-violet-700 dark:text-violet-400",
    noted: "bg-slate-500/10 text-slate-700 dark:text-slate-400",
    done: "bg-success/15 text-success",
    completed: "bg-success/15 text-success",
    applied: "bg-success/15 text-success",
    success: "bg-success/15 text-success",
    failed: "bg-destructive/15 text-destructive",
    dead_letter: "bg-destructive/10 text-destructive",
    rejected: "bg-destructive/15 text-destructive",
    rolled_back: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
    in_progress: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  };
  return <Badge className={colors[status] || "bg-muted text-muted-foreground"}>{status}</Badge>;
}

function RiskBadge({ risk }: { risk?: string }) {
  if (!risk) return <span className="text-xs text-muted-foreground">—</span>;
  const color =
    risk.toUpperCase() === "HIGH"
      ? "bg-destructive/15 text-destructive"
      : risk.toUpperCase() === "MEDIUM"
        ? "bg-warning/15 text-warning"
        : "bg-slate-500/10 text-slate-700 dark:text-slate-400";
  return <Badge className={color}>{risk.toUpperCase()}</Badge>;
}

function pct(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "—";
  return `${Math.round(n * 100) / 100}%`;
}

export function StrategyShell({
  clientStrategies,
  recommendations,
  auditLog,
  summary,
  timestamp,
  initialClientId,
  initialEventType,
  history,
  timeline,
  auditLogDeep,
  scoringRuns,
  deepInsights,
  rollbackJobs,
  sheetPending,
  clients,
}: StrategyShellProps) {
  const router = useRouter();
  const { addToast } = useToast();
  const [tab, setTab] = useState<TabKey>("timeline");
  const [clientFilter, setClientFilter] = useState(initialClientId);
  const [statusFilter, setStatusFilter] = useState<string>("");

  // Compare state
  const [compareId1, setCompareId1] = useState<string>("");
  const [compareId2, setCompareId2] = useState<string>("");
  const [compareResult, setCompareResult] = useState<StrategyComparePairResponse | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);

  // ── KPI calculations ─────────────────────────────────────────────────
  const totalThisWeek = useMemo(() => {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const t = timeline?.items?.filter((i) => new Date(i.createdAt || i.created_at || 0).getTime() >= weekAgo).length ?? 0;
    const h = history?.items?.filter((i) => new Date(i.created_at || 0).getTime() >= weekAgo).length ?? 0;
    return t + h;
  }, [timeline, history]);

  const pendingApproval = summary.recommendation_by_status?.pending ?? 0;
  const executedSuccess = useMemo(() => {
    const t = timeline?.items?.filter((i) => ["done", "completed", "applied", "success"].includes((i.status || "").toLowerCase())).length ?? 0;
    const a = auditLog.filter((x) => (x.event_type || "").toLowerCase().includes("execution_succeeded")).length;
    return t + a;
  }, [timeline, auditLog]);
  const executedFailed = useMemo(() => {
    const t = timeline?.items?.filter((i) => ["failed", "dead_letter", "rejected"].includes((i.status || "").toLowerCase())).length ?? 0;
    const a = auditLog.filter((x) =>
      ["execution_failed", "execution_dead_lettered", "approval_rejected"].includes((x.event_type || "").toLowerCase()),
    ).length;
    return t + a;
  }, [timeline, auditLog]);
  const successRate = executedSuccess + executedFailed > 0
    ? Math.round((executedSuccess / (executedSuccess + executedFailed)) * 100)
    : 0;

  const statusLine = pendingApproval > 0
    ? `🟡 ${pendingApproval} rekomendasi pending approval lo. Tangani dulu.`
    : successRate >= 80
      ? `🟢 Win rate ${successRate}% — strategi running sehat.`
      : successRate > 0
        ? `🟠 Win rate ${successRate}% — perlu review high-risk items.`
        : `🟢 Strategi running · ${summary.client_strategy_total} clients tracked`;

  // ── Handlers ────────────────────────────────────────────────────────
  async function runCompare() {
    const a = Number(compareId1);
    const b = Number(compareId2);
    if (!a || !b) {
      addToast("warning", "Isi kedua ID snapshot dulu");
      return;
    }
    setCompareLoading(true);
    try {
      const res = await getStrategyCompareByIds(a, b);
      setCompareResult(res);
      if (!res) addToast("warning", "Snapshot tidak ditemukan");
    } catch (err) {
      addToast("error", "Compare gagal", String(err));
    } finally {
      setCompareLoading(false);
    }
  }

  async function handleApplyInsight(clientId: string, category?: string, finding?: string, recommendation?: string) {
    try {
      await applyStrategyInsight(clientId, { category, finding, recommendation });
      addToast("success", "Insight queued", `Strategy item dibuat untuk ${clientId}`);
      router.refresh();
    } catch (err) {
      addToast("error", "Apply gagal", String(err));
    }
  }

  async function handleRollback(jobId: string) {
    try {
      await executeRollback(jobId);
      addToast("success", "Rollback dijalankan", `Job ${jobId} diproses`);
      router.refresh();
    } catch (err) {
      addToast("error", "Rollback gagal", String(err));
    }
  }

  async function handleSheetRetry(itemId: string | number) {
    try {
      await forceSheetRetry(itemId);
      addToast("success", "Retry dikirim", `Item ${itemId} dipaksa retry`);
      router.refresh();
    } catch (err) {
      addToast("warning", "Retry belum tersedia", "Endpoint belum tersedia — akan di-retry saat cron jalan.");
    }
  }

  // ── Derived lists ────────────────────────────────────────────────────
  const timelineItems = timeline?.items ?? [];
  const filteredTimeline = timelineItems.filter((i) => {
    if (clientFilter && (i.clientId || i.client_id) !== clientFilter) return false;
    if (statusFilter && (i.status || "").toLowerCase() !== statusFilter.toLowerCase()) return false;
    return true;
  });

  const historyItems = history?.items ?? [];
  const auditEntries = auditLogDeep?.entries ?? auditLog ?? [];
  const rollbackList = rollbackJobs?.jobs ?? [];
  const sheetList = sheetPending?.items ?? [];
  const insightsList = deepInsights?.insights ?? [];
  const runsList = scoringRuns?.runs ?? [];

  const distinctStatuses = Array.from(new Set(timelineItems.map((i) => i.status).filter(Boolean)));

  return (
    <div className="space-y-6">
      {/* ── Premium Header ──────────────────────────────────────────── */}
      <BlurFade delay={0} inView>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Target className="size-3.5" />
            <span>Intelligence</span>
            <span className="text-border">/</span>
            <span>Strategy Workflow</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Strategy Brain
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{statusLine}</p>
        </div>
      </div>
      </BlurFade>

      {/* ── WorkflowGuide 4-step ────────────────────────────────────── */}
      <WorkflowGuide
        title="Cara kerja Strategy Workflow (4 step)"
        steps={[
          {
            emoji: "1",
            title: "Generate",
            description: "AI pipeline-strategist + ai-learning generate 50–100 strategy item per hari → masuk strategy_action_queue.",
          },
          {
            emoji: "2",
            title: "Classify",
            description: "classifyQueueType routing otomatis: brain (auto), human (Boss approval), worker (auto-execute).",
          },
          {
            emoji: "3",
            title: "Approve",
            description: "Boss approve item MEDIUM/HIGH risk di /admin/queues atau di tab ini. LOW risk auto-approved.",
          },
          {
            emoji: "4",
            title: "Execute",
            description: "queue-processor (setiap 15 menit) delegasi ke Ads-Patrol / SEO-Writer / GSC-Indexer sesuai action_area.",
          },
        ]}
        tips={[
          "KPI di atas pantau full lifecycle: total → pending → executed → success rate.",
          "Tab Timeline = jejak 30 hari. Tab Compare = before vs after dua snapshot.",
          "Sheet Pending = item yang gagal ditulis ke Google Sheet. Force Retry untuk kick ulang.",
        ]}
      />

      {/* ── Hero KPI 4 cards ───────────────────────────────────────── */}
      <BlurFade delay={0.1} inView>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <HeroKpi
          label="🎯 Total Strategy Items (7d)"
          value={totalThisWeek}
          icon={<Brain className="size-5" />}
          sub={`${timelineItems.length + historyItems.length} total semua waktu`}
          hint="Generated AI strategy"
          tone="neutral"
          variant="compact"
        />
        <HeroKpi
          label="⏳ Pending Approval"
          value={pendingApproval}
          icon={<Clock className="size-5" />}
          sub={pendingApproval > 0 ? "Butuh Boss action" : "Semua clear"}
          hint="Antrian human queue"
          tone={pendingApproval > 5 ? "bad" : pendingApproval > 0 ? "warn" : "ok"}
          variant="compact"
        />
        <HeroKpi
          label="✅ Executed (7d)"
          value={executedSuccess}
          icon={<CheckCircle2 className="size-5" />}
          sub={`${executedFailed} failed`}
          hint="Status done/success"
          tone="ok"
          variant="compact"
        />
        <HeroKpi
          label="📊 Success Rate"
          value={`${successRate}%`}
          icon={<BarChart3 className="size-5" />}
          sub={`${executedSuccess}/${executedSuccess + executedFailed}`}
          hint="Tanpa failure"
          tone={successRate >= 80 ? "ok" : successRate >= 50 ? "warn" : "bad"}
          variant="compact"
        />
      </div>
      </BlurFade>

      {/* ── Filter Bar ─────────────────────────────────────────────── */}
      <MagicCard>
        <CardContent className="p-3">
          <div className="flex flex-col gap-2 md:flex-row md:items-center">
            <div className="relative flex-1">
              <Input
                value={clientFilter}
                onChange={(e) => setClientFilter(e.target.value)}
                placeholder="Filter by client ID…"
                className="h-8 text-sm font-mono"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-xs uppercase text-muted-foreground">Status:</span>
              <Button
                size="sm"
                variant={statusFilter === "" ? "default" : "outline"}
                className="h-7 text-xs"
                onClick={() => setStatusFilter("")}
              >
                any
              </Button>
              {distinctStatuses.slice(0, 6).map((s) => (
                <Button
                  key={`sf-${s}`}
                  size="sm"
                  variant={statusFilter === s ? "default" : "outline"}
                  className="h-7 text-xs"
                  onClick={() => setStatusFilter(statusFilter === s ? "" : s)}
                >
                  {s}
                </Button>
              ))}
            </div>
            {clients && clients.length > 0 && (
              <select
                value={clientFilter}
                onChange={(e) => setClientFilter(e.target.value)}
                className="h-8 rounded-md border bg-background px-2 text-xs"
                aria-label="Pick client"
              >
                <option value="">All clients</option>
                {clients.slice(0, 30).map((c) => (
                  <option key={c.client_id} value={c.client_id}>
                    {c.nama}
                  </option>
                ))}
              </select>
            )}
          </div>
        </CardContent>
      </MagicCard>

      {/* ── Tabs ────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-1 overflow-x-auto border-b">
        {TABS.map((t) => {
          const Icon = t.icon;
          const isActive = tab === t.key;
          const count =
            t.key === "timeline" ? filteredTimeline.length
            : t.key === "compare" ? historyItems.length
            : t.key === "insights" ? insightsList.length
            : t.key === "audit" ? auditEntries.length
            : rollbackList.length;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-2 text-sm font-medium whitespace-nowrap",
                isActive ? "border-b-2 border-primary text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" />
              {t.label}
              {count > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-muted px-1 text-[10px] font-bold tabular-nums text-muted-foreground">
                  {count > 99 ? "99+" : count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ── TAB: Timeline ─────────────────────────────────────────── */}
      {tab === "timeline" && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Layers className="size-4" />
              Strategy Timeline — 30 hari terakhir
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {filteredTimeline.length === 0 && historyItems.length === 0 ? (
              <EmptyState icon={<span className="text-2xl">📭</span>} title="Belum ada timeline" description="Strategy item akan muncul di sini setelah AI generate pertama kali." />
            ) : (
              <div className="relative max-h-[600px] overflow-y-auto p-3">
                <div className="absolute left-7 top-3 bottom-3 w-px bg-border" />
                {filteredTimeline.slice(0, 50).map((item) => {
                  const date = item.createdAt || item.created_at || "";
                  const summary = item.summary || item.executive_summary || "";
                  const status = item.status || "unknown";
                  return (
                    <div key={`tl-${item.id}`} className="relative mb-3 flex gap-3 pl-2">
                      <div className="z-10 mt-1 size-3 rounded-full bg-primary ring-2 ring-background" />
                      <div className="flex-1 rounded-md border bg-card p-2 text-xs">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-muted-foreground">
                            <RelativeTime iso={date} />
                          </span>
                          <span className="font-medium">{item.clientName || item.client_name || item.clientId || item.client_id}</span>
                          <StatusBadge status={status} />
                          {typeof item.confidence === "number" && (
                            <Badge variant="outline" className="text-[10px]">
                              conf {pct(item.confidence)}
                            </Badge>
                          )}
                        </div>
                        {summary && <div className="mt-1 text-foreground">{summary}</div>}
                        {item.recommendations && Array.isArray(item.recommendations) && item.recommendations.length > 0 && (
                          <div className="mt-1 text-muted-foreground">
                            {item.recommendations.length} recommendation item
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                {filteredTimeline.length === 0 && historyItems.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs text-muted-foreground">No timeline data, showing history instead:</div>
                    {historyItems.slice(0, 30).map((h) => (
                      <div key={`h-${h.id}`} className="relative mb-2 flex gap-3 pl-2">
                        <div className="z-10 mt-1 size-3 rounded-full bg-muted-foreground ring-2 ring-background" />
                        <div className="flex-1 rounded-md border bg-card p-2 text-xs">
                          <div className="flex items-center gap-2 flex-wrap">
                            <RelativeTime iso={h.created_at} />
                            <span className="font-medium">{h.client_name || h.client_id}</span>
                            <Badge variant="outline">{h.report_type || "report"}</Badge>
                            <StatusBadge status={h.status || "noted"} />
                          </div>
                          {h.executive_summary && <div className="mt-1">{h.executive_summary}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ── TAB: Compare ───────────────────────────────────────────── */}
      {tab === "compare" && (
        <div className="space-y-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <GitCompare className="size-4" />
                Compare two strategy snapshots
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3">
              <div className="flex flex-col gap-2 md:flex-row md:items-end">
                <div className="flex-1">
                  <label className="text-xs text-muted-foreground">Snapshot ID #1</label>
                  <Input
                    value={compareId1}
                    onChange={(e) => setCompareId1(e.target.value)}
                    placeholder="contoh: 12"
                    className="h-8 text-sm font-mono"
                    type="number"
                  />
                </div>
                <div className="flex-1">
                  <label className="text-xs text-muted-foreground">Snapshot ID #2</label>
                  <Input
                    value={compareId2}
                    onChange={(e) => setCompareId2(e.target.value)}
                    placeholder="contoh: 34"
                    className="h-8 text-sm font-mono"
                    type="number"
                  />
                </div>
                <Button onClick={runCompare} disabled={compareLoading} size="sm" className="h-8">
                  {compareLoading ? <Loader2 className="size-3 animate-spin" /> : <Zap className="size-3" />}
                  <span className="ml-1">Compare</span>
                </Button>
              </div>
              <div className="mt-2 text-xs text-muted-foreground">
                Snapshot ID tersedia dari tab Timeline. Pick 2 waktu berbeda untuk lihat before vs after.
              </div>
            </CardContent>
          </Card>

          {compareResult && (
            <div className="grid gap-3 md:grid-cols-2">
              {[compareResult.snapshot1, compareResult.snapshot2].map((s, i) => (
                <Card key={`cmp-${s.id}-${i}`}>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-xs flex items-center justify-between">
                      <span>Snapshot #{s.id} {i === 0 ? "(Before)" : "(After)"}</span>
                      <StatusBadge status={s.status || "noted"} />
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs">
                    <div><span className="text-muted-foreground">Client:</span> {s.clientName || s.clientId}</div>
                    <div><span className="text-muted-foreground">Type:</span> {s.reportType || "—"}</div>
                    <div><span className="text-muted-foreground">Confidence:</span> {pct(s.confidence)}</div>
                    <div><span className="text-muted-foreground">Created:</span> <RelativeTime iso={s.createdAt} /></div>
                    {s.summary && <div className="mt-1 rounded bg-muted/50 p-2">{s.summary}</div>}
                    {s.metrics && Object.keys(s.metrics).length > 0 && (
                      <div className="mt-1">
                        <div className="text-muted-foreground">Metrics:</div>
                        <div className="grid grid-cols-2 gap-1 mt-1">
                          {Object.entries(s.metrics).slice(0, 6).map(([k, v]) => (
                            <div key={k} className="flex justify-between rounded bg-muted/30 px-2 py-0.5">
                              <span>{k}</span>
                              <span className="font-mono">{String(v)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {compareResult && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs flex items-center gap-2">
                  <Sparkles className="size-3.5 text-primary" />
                  AI Insight — Before vs After
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs">
                {(() => {
                  const a = compareResult.snapshot1;
                  const b = compareResult.snapshot2;
                  const confDelta = (b.confidence || 0) - (a.confidence || 0);
                  const winner = confDelta > 0 ? b : confDelta < 0 ? a : null;
                  const win = winner ? `${winner === b ? "After" : "Before"} (confidence ${pct(Math.abs(confDelta))} lebih tinggi)` : "Seimbang";
                  return (
                    <div className="rounded-md border bg-muted/30 p-3">
                      <div className="font-medium">
                        {winner ? `🏆 Win: ${win}` : "⚖️ Draw"}
                      </div>
                      <div className="mt-1 text-muted-foreground">
                        Confidence delta: {confDelta >= 0 ? "+" : ""}{pct(confDelta)}.
                        Status {a.status || "—"} → {b.status || "—"}.
                      </div>
                    </div>
                  );
                })()}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ── TAB: Deep Insights ────────────────────────────────────── */}
      {tab === "insights" && (
        <div className="space-y-3">
          <SectionHeader title="Per-Client AI Insights" subtitle={`${insightsList.length} insights · ${runsList.length} scoring runs`} />
          {insightsList.length === 0 ? (
            <EmptyState
              icon={<span className="text-2xl">🧠</span>}
              title="Belum ada deep insights"
              description="Deep-AI-Analyst worker generate insights setiap hari jam 06:30. Cek lagi nanti atau trigger manual."
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {insightsList.map((ins, i) => {
                const cid = ins.clientId || ins.client_id || "";
                const conf = ins.confidence ?? 0;
                const evidence = ins.evidenceCount ?? ins.evidence_count ?? 0;
                return (
                  <Card key={`ins-${cid}-${i}`}>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-xs flex items-center justify-between gap-2">
                        <span className="truncate">{ins.client_name || cid}</span>
                        <Badge className={conf >= 0.7 ? "bg-success/15 text-success" : conf >= 0.4 ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground"}>
                          {Math.round(conf * 100)}% conf
                        </Badge>
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2 text-xs">
                      {ins.category && (
                        <div>
                          <span className="text-muted-foreground">Category: </span>
                          <Badge variant="outline" className="ml-1">{ins.category}</Badge>
                        </div>
                      )}
                      {(ins.finding || ins.insight) && (
                        <div className="rounded bg-muted/30 p-2">{ins.finding || ins.insight}</div>
                      )}
                      {ins.recommendation && (
                        <div className="text-success">→ {ins.recommendation}</div>
                      )}
                      <div className="flex items-center justify-between text-muted-foreground">
                        <span>{evidence} evidence</span>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 text-[10px]"
                          onClick={() => handleApplyInsight(cid, ins.category, ins.finding || ins.insight, ins.recommendation)}
                        >
                          Apply Insight
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          {runsList.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs flex items-center gap-2">
                  <BarChart3 className="size-3.5" />
                  Recent Scoring Runs
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="px-3 py-1.5">Client</th>
                      <th className="px-3 py-1.5">Score</th>
                      <th className="px-3 py-1.5">Status</th>
                      <th className="px-3 py-1.5">Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runsList.slice(0, 10).map((r) => (
                      <tr key={`run-${r.id}`} className="border-b">
                        <td className="px-3 py-1.5">{r.clientId || r.client_id}</td>
                        <td className="px-3 py-1.5 font-mono">{r.score ?? r.overall_score ?? "—"}</td>
                        <td className="px-3 py-1.5">{r.status && <StatusBadge status={r.status} />}</td>
                        <td className="px-3 py-1.5 text-muted-foreground">
                          <RelativeTime iso={r.createdAt || r.created_at || ""} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ── TAB: Audit Log ────────────────────────────────────────── */}
      {tab === "audit" && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Activity className="size-4" />
              Audit Log — Siapa approve apa, siapa execute, hasilnya apa
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-3 py-2">When</th>
                  <th className="px-3 py-2">Client</th>
                  <th className="px-3 py-2">Action</th>
                  <th className="px-3 py-2">Risk</th>
                  <th className="px-3 py-2">Status Before → After</th>
                  <th className="px-3 py-2">Actor</th>
                </tr>
              </thead>
              <tbody>
                {auditEntries.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">
                      No audit entries
                    </td>
                  </tr>
                )}
                {auditEntries.slice(0, 50).map((a: any, i: number) => (
                  <tr key={`audit-${a.id || i}`} className="border-b hover:bg-muted/30">
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      <RelativeTime iso={a.timestamp || a.created_at || ""} />
                    </td>
                    <td className="px-3 py-2 text-xs">{a.client_name || a.client_id || "—"}</td>
                    <td className="px-3 py-2 text-xs">{a.action || a.event || a.event_type || "—"}</td>
                    <td className="px-3 py-2"><RiskBadge risk={a.risk_level} /></td>
                    <td className="px-3 py-2 text-xs font-mono text-muted-foreground">
                      {a.status_before || "—"} → {a.status_after || "—"}
                    </td>
                    <td className="px-3 py-2 text-xs font-mono text-muted-foreground">
                      {a.userId || a.user_id || a.actor || "system"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* ── TAB: Rollback Jobs ────────────────────────────────────── */}
      {tab === "rollback" && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Undo2 className="size-4" />
              Failed Executions — Rollback Capability
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {rollbackList.length === 0 ? (
              <EmptyState
                icon={<span className="text-2xl">✅</span>}
                title="No rollback jobs"
                description="Semua execution sukses. Rollback job dibuat saat execution failed atau butuh revert."
              />
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-2">Job ID</th>
                    <th className="px-3 py-2">Strategy Action</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Created</th>
                    <th className="px-3 py-2">Result</th>
                    <th className="px-3 py-2">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {rollbackList.map((j) => (
                    <tr key={`rb-${j.id}`} className="border-b hover:bg-muted/30">
                      <td className="px-3 py-2 font-mono text-xs">{String(j.id).slice(0, 12)}</td>
                      <td className="px-3 py-2 font-mono text-xs">{j.strategyActionId || j.strategy_action_id || "—"}</td>
                      <td className="px-3 py-2"><StatusBadge status={j.status} /></td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        <RelativeTime iso={j.createdAt || j.created_at || ""} />
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground truncate max-w-[200px]">
                        {j.result || j.error || j.reason || "—"}
                      </td>
                      <td className="px-3 py-2">
                        {j.status !== "rolled_back" && (
                          <Button size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => handleRollback(String(j.id))}>
                            <Undo2 className="size-3" />
                            <span className="ml-1">Rollback</span>
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* ── Bottom: Sheet Pending ──────────────────────────────────── */}
      <MagicCard className="relative border-amber-500/30">
        <BorderBeam size={100} duration={7} colorFrom="#f59e0b" colorTo="#ef4444" />
        <CardHeader className="pb-2 bg-amber-500/5">
          <CardTitle className="text-sm flex items-center gap-2">
            <RefreshCw className="size-4 text-amber-600" />
            Sheet Pending — Retry Queue
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {sheetList.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              ✅ Semua item sudah ditulis ke Google Sheet. Tidak ada antrian retry.
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-3 py-2">ID</th>
                  <th className="px-3 py-2">Client</th>
                  <th className="px-3 py-2">Sheet</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Attempts</th>
                  <th className="px-3 py-2">Created</th>
                  <th className="px-3 py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {sheetList.map((s) => (
                  <tr key={`sp-${s.id}`} className="border-b hover:bg-muted/30">
                    <td className="px-3 py-2 font-mono text-xs">{String(s.id).slice(0, 12)}</td>
                    <td className="px-3 py-2 text-xs">{s.client_name || s.clientId || s.client_id || "—"}</td>
                    <td className="px-3 py-2 text-xs">{s.sheetName || s.sheet_name || "—"}</td>
                    <td className="px-3 py-2"><StatusBadge status={s.status} /></td>
                    <td className="px-3 py-2 text-xs font-mono">{s.attempts ?? "—"}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      <RelativeTime iso={s.createdAt || s.created_at || ""} />
                    </td>
                    <td className="px-3 py-2">
                      <Button size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => handleSheetRetry(s.id)}>
                        <RefreshCw className="size-3" />
                        <span className="ml-1">Force Retry</span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </MagicCard>

      {/* ── Legacy Snapshot view (collapsed) ───────────────────────── */}
      {(clientStrategies.length > 0 || recommendations.length > 0) && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs flex items-center gap-2 text-muted-foreground">
              <Brain className="size-3.5" />
              Legacy Snapshot — {clientStrategies.length} client strategies · {recommendations.length} recommendations
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="grid gap-2 p-3 md:grid-cols-3">
              {clientStrategies.slice(0, 6).map((cs) => (
                <div key={`cs-${cs.id}`} className="rounded border bg-muted/20 p-2 text-xs">
                  <div className="font-medium">{cs.client_name || cs.client_id}</div>
                  <div className="text-muted-foreground">Score: {cs.overall_score}/100</div>
                  <div className="text-muted-foreground">
                    <RelativeTime iso={cs.generated_at} />
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Footer ─────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Last refresh <RelativeTime iso={timestamp} /></span>
        <span>
          {history?.total ?? 0} history · {timeline?.total ?? 0} timeline · {auditEntries.length} audit · {rollbackList.length} rollback
        </span>
      </div>
    </div>
  );
}