import {
  AlertTriangle,
  ListTodo,
  Cpu,
  Briefcase,
  Layers,
  RefreshCw,
  HeartPulse,
  CheckCircle2,
  Sparkles,
  Zap,
  Clock,
  TrendingUp,
  AlertCircle,
  ArrowRight,
  Activity,
} from "lucide-react";
import { motion } from "framer-motion";
import Link from "next/link";
import { Suspense } from "react";
import {
  PageHeader,
  HeroKpi,
  AdminBadge,
} from "@/components/admin";
import { HealthScoreRing } from "@/components/admin/v3-extras";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { requireAdmin } from "@/lib/auth/guards";
import {
  getDashboard,
  summarizeWorkers,
  topQueueAreas,
} from "@/lib/api/admin";
import { TopProblemClients } from "./_components/top-problem-clients";
import { SpendSummary } from "./_components/spend-summary";
import { DashboardActionBanner, DashboardHealthHero, DashboardQuickActions } from "./_components/dashboard-pieces";
import { QueueSummary } from "./_components/queue-summary";
import { WorkerStatusBreakdown } from "./_components/worker-status-breakdown";
import { DivisionHealthCard } from "./_components/division-health-card";
import { SystemHealthCard } from "./_components/system-health-card";
import { ClientPerformanceTable } from "./_components/client-performance-table";
import { QuickActions } from "./_components/quick-actions";
import { LiveActivity } from "./_components/live-activity";
import { AlertsFeed } from "./_components/alerts-feed";
import { AiBrainCard } from "./_components/ai-brain-card";
import { AiLearningCard } from "./_components/ai-learning-card";
import { WinningCampaignsMini } from "./_components/winning-campaigns-mini";
import { HeartbeatCard } from "./_components/heartbeat-card";
import { ClientInsightsCard } from "./_components/client-insights-card";
import { ComponentErrorBoundary, PageWrapper } from "@/components/admin";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { BreadcrumbItem } from "@/components/admin/breadcrumbs";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard · AgencyOS" };

// ─── Skeleton Components ──────────────────────────────────────────────────────

function DashboardHeaderSkeleton() {
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <Skeleton className="h-4 w-32 mb-2" />
          <Skeleton className="h-8 w-64 mb-1" />
          <Skeleton className="h-5 w-96" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-24" />
          <Skeleton className="h-9 w-24" />
        </div>
      </div>
    </div>
  );
}

function ActionBannerSkeleton() {
  return (
    <div className="rounded-2xl border border-dashed p-5">
      <div className="flex items-start gap-4">
        <Skeleton className="size-12 rounded-xl" />
        <div className="flex-1 space-y-3">
          <Skeleton className="h-6 w-64" />
          <Skeleton className="h-4 w-96" />
          <div className="flex gap-2">
            <Skeleton className="h-9 w-32" />
            <Skeleton className="h-9 w-32" />
          </div>
        </div>
      </div>
    </div>
  );
}

function HealthHeroSkeleton() {
  return (
    <div className="rounded-2xl border p-6 lg:p-7 h-full">
      <div className="flex items-center gap-2 mb-4">
        <Skeleton className="size-4 rounded-full" />
        <Skeleton className="h-4 w-32" />
      </div>
      <Skeleton className="h-16 w-32 mb-2" />
      <Skeleton className="h-5 w-64 mb-4" />
      <div className="flex items-center gap-4">
        <Skeleton className="h-24 w-24 rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
    </div>
  );
}

function KPICardSkeleton() {
  return (
    <Card>
      <CardHeader className="pb-2">
        <Skeleton className="h-4 w-24 mb-2" />
        <Skeleton className="h-8 w-20" />
      </CardHeader>
      <CardContent>
        <Skeleton className="h-4 w-full mb-2" />
        <Skeleton className="h-12 w-full" />
      </CardContent>
    </Card>
  );
}

function QuickActionsSkeleton() {
  return (
    <div className="flex flex-wrap gap-2">
      {[1, 2, 3, 4].map((i) => (
        <Skeleton key={i} className="h-10 w-32" />
      ))}
    </div>
  );
}

function GenericCardSkeleton() {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-6 w-48 mb-2" />
        <Skeleton className="h-4 w-64" />
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function AiTrioCardSkeleton() {
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <Skeleton className="h-5 w-32 mb-1" />
            <Skeleton className="h-3 w-48" />
          </div>
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-2 mb-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="rounded-lg bg-muted/40 p-2">
              <Skeleton className="h-6 w-8 mx-auto mb-1" />
              <Skeleton className="h-3 w-12 mx-auto" />
            </div>
          ))}
        </div>
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      </CardContent>
    </Card>
  );
}

function ClientInsightsSkeleton() {
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <Skeleton className="h-5 w-40 mb-1" />
            <Skeleton className="h-3 w-48" />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="rounded-lg border p-3">
              <div className="flex items-center justify-between mb-2">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-5 w-12 rounded-full" />
              </div>
              <Skeleton className="h-3 w-full mb-1" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export default async function DashboardPage() {
  const user = await requireAdmin();
  const data = await getDashboard();

  const generatedAt = data?.generatedAt ? new Date(data.generatedAt) : new Date();
  const secondsSinceRefresh = Math.max(
    1,
    Math.round((Date.now() - generatedAt.getTime()) / 1000),
  );

  // ─── Derived metrics ────────────────────────────────────────────
  const activeClients = data?.active_clients ?? 0;
  const totalClients = data?.total_clients ?? 0;
  const pendingClients = Math.max(0, totalClients - activeClients);

  const openAlerts = data?.open_alerts ?? 0;
  const criticalAlerts = data?.critical_alerts ?? 0;
  const warningAlerts = Math.max(0, openAlerts - criticalAlerts);

  const pendingApprovals =
    data?.approvalQueue?.filter((q) => q.approval_status === "pending").length ?? 0;
  const refTime = generatedAt.getTime();
  const SLA_MS = 24 * 60 * 60 * 1000;
  let stalePending = 0;
  const queue = data?.approvalQueue ?? [];
  for (let i = 0; i < queue.length; i += 1) {
    const q = queue[i];
    if (q.approval_status !== "pending") continue;
    const ref =
      q.approval_requested_at ?? q.created_at ?? q.last_run_at ?? null;
    if (!ref) continue;
    if (refTime - new Date(ref).getTime() > SLA_MS) stalePending += 1;
  }

  const workerCounts = summarizeWorkers(data?.workers);
  const activeWorkers = workerCounts.total - workerCounts.disabled;
  const healthyPct =
    activeWorkers > 0
      ? Math.round((workerCounts.success / activeWorkers) * 100)
      : 0;
  const problemWorkers =
    workerCounts.error + workerCounts.stale + workerCounts.idle;

  const totalSpend30d = (data?.divisionsAndClients ?? []).reduce(
    (s, c) => s + Number(c.kpi?.spend30d ?? 0),
    0,
  );

  const cpList = topQueueAreas(data?.approvalQueue, 5);

  const healthScore = data?.agencyHealthScore ?? data?.overall_health ?? 0;

  // Trend data
  const chart = data?.chart_data ?? [];
  const spendTrend = chart.map((c) => Number(c.spend ?? 0)).slice(-12);
  const alertTrend = chart.map((c) => Number(c.alerts ?? 0)).slice(-12);
  const queueTrend = chart.map((c) => Number(c.queue ?? 0)).slice(-12);

  const breadcrumbs: BreadcrumbItem[] = [
    { label: "Dashboard", href: "/admin/dashboard" },
  ];

  // Health classification
  const healthStatus = healthScore >= 80 ? "sehat" : healthScore >= 60 ? "perhatian" : "kritis";
  const healthSubtext =
    healthStatus === "sehat"
      ? "Semua sistem sehat. Gas terus! 🚀"
      : healthStatus === "perhatian"
        ? "Ada yang perlu dicek. Yuk lihat."
        : "Perlu tindakan segera. Yuk prioritaskan.";

  // ─── Greeting (time-based) ──────────────────────────────────────
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Selamat pagi" : hour < 18 ? "Selamat siang" : "Selamat malam";
  const greetingEmoji = hour < 12 ? "☀️" : hour < 18 ? "👋" : "🌙";
  const firstName = user.name.split(" ")[0];

  // Status summary (single line for header)
  const statusLine =
    criticalAlerts > 0
      ? `🔴 ${criticalAlerts} alert kritis butuh aksi sekarang`
      : stalePending > 0
        ? `🟡 ${stalePending} approval lewat 24 jam — perlu ditindaklanjuti`
        : pendingApprovals > 0
          ? `🟡 ${pendingApprovals} item menunggu approval lo`
          : `🟢 Semua aman. Saatnya planning atau ngopi dulu ☕`;

  // Total issues to fix (single number, prominent)
  const totalIssues =
    (criticalAlerts > 0 ? 1 : 0) +
    (stalePending > 0 ? 1 : 0) +
    (workerCounts.error > 0 ? 1 : 0);

  return (
    <PageWrapper>
    <div className="space-y-5">
      {/* ─── 0. LIVE STATUS BAR (sticky Sentry.io style) ────────── */}
      <div className="sticky top-0 z-20 -mx-4 border-b border-border/60 bg-background/85 px-4 py-1.5 backdrop-blur-md sm:-mx-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-2.5">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500"></span>
            </span>
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Live
            </span>
            <span className="hidden text-xs text-border sm:inline">/</span>
            <span className="hidden text-xs text-muted-foreground sm:inline tabular-nums">
              <RefreshCw className="mr-1 inline-block size-2.5 -translate-y-px animate-subtle-pulse text-muted-foreground/70" />
              {secondsSinceRefresh < 60
                ? `${secondsSinceRefresh}s ago`
                : `${Math.floor(secondsSinceRefresh / 60)}m ago`}
            </span>
            <span className="hidden text-xs text-border md:inline">/</span>
            <span className="hidden text-xs text-muted-foreground md:inline tabular-nums">
              <span className="font-semibold text-foreground">{activeWorkers}</span> workers
            </span>
            <span className="hidden text-xs text-border lg:inline">/</span>
            <span className="hidden text-xs text-muted-foreground lg:inline tabular-nums">
              <span className="font-semibold text-foreground">{totalClients}</span> clients
            </span>
            <span className="hidden text-xs text-border lg:inline">/</span>
            <span className="hidden text-xs text-muted-foreground lg:inline tabular-nums">
              <span className="font-semibold text-foreground">Rp {(totalSpend30d / 1000000).toFixed(1)}M</span> 30d
            </span>
          </div>
          <div className="flex items-center gap-1">
            {criticalAlerts > 0 && (
              <Link href="/admin/alerts?severity=critical" className="flex items-center gap-1 rounded-md bg-rose-500/10 px-2 py-1 text-[11px] font-bold text-rose-700 transition-all hover:-translate-y-px hover:bg-rose-500/20 dark:text-rose-300">
                <span className="size-1.5 animate-pulse rounded-full bg-rose-500"></span>
                <span className="tabular-nums">{criticalAlerts}</span> critical
              </Link>
            )}
            {stalePending > 0 && (
              <Link href="/admin/queues?status=pending&stale=1" className="flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-1 text-[11px] font-bold text-amber-700 transition-all hover:-translate-y-px hover:bg-amber-500/20 dark:text-amber-300">
                <span className="size-1.5 rounded-full bg-amber-500"></span>
                <span className="tabular-nums">{stalePending}</span> stale
              </Link>
            )}
            {workerCounts.error > 0 && (
              <Link href="/admin/workers?status=error" className="flex items-center gap-1 rounded-md bg-rose-500/10 px-2 py-1 text-[11px] font-bold text-rose-700 transition-all hover:-translate-y-px hover:bg-rose-500/20 dark:text-rose-300">
                <span className="size-1.5 rounded-full bg-rose-500"></span>
                <span className="tabular-nums">{workerCounts.error}</span> err
              </Link>
            )}
            <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs transition-transform hover:-translate-y-px">
              <Link href="/admin/brain">
                <Sparkles className="mr-1 size-3 text-violet-500" />
                Brain
              </Link>
            </Button>
            <Button asChild size="sm" className="h-7 px-2 text-xs transition-transform hover:-translate-y-px hover:shadow-md">
              <Link href="/admin/queues?status=pending">
                <Zap className="mr-1 size-3" />
                <span className="tabular-nums">{pendingApprovals}</span> approval
              </Link>
            </Button>
          </div>
        </div>
      </div>

      {/* ─── 1. PAGE HEADER (greeting + status line) ─────────────── */}
      <div className="animate-fade-in-up space-y-1" style={{ animationDelay: "60ms" }}>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <span>Dashboard</span>
              <span className="text-border">/</span>
              <span>Overview</span>
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
              {greeting}, <span className="bg-gradient-to-r from-primary to-info bg-clip-text text-transparent">{firstName}</span> {greetingEmoji}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">{statusLine}</p>
          </div>
        </div>
      </div>

      {/* ─── 2. ACTION REQUIRED (prominent banner) ── */}
      <div className="animate-fade-in-up transition-transform duration-300 hover:-translate-y-0.5" style={{ animationDelay: "120ms" }}>
        <DashboardActionBanner
          criticalAlerts={criticalAlerts}
          stalePending={stalePending}
          workerErrorCount={workerCounts.error}
          pendingApprovals={pendingApprovals}
          warningAlerts={warningAlerts}
        />
      </div>

      {/* ─── 3. HERO HEALTH CARD + 4 KPI CARDS ──────────────────── */}
      <div
        className="grid grid-cols-1 gap-4 animate-fade-in-up lg:grid-cols-3"
        style={{ animationDelay: "180ms" }}
      >
        <DashboardHealthHero
          healthScore={healthScore}
          workerCounts={workerCounts}
        />

        {/* 4 KPI cards - tighter, more uniform */}
        <div className="grid grid-cols-2 gap-3 lg:col-span-2">
          <div className="transition-transform duration-200 hover:-translate-y-0.5">
            <HeroKpi
              label="💼 Client"
              value={`${activeClients}/${totalClients}`}
              icon={<Briefcase className="size-5" />}
              sub={pendingClients > 0 ? `${pendingClients} belum onboard` : "Semua onboard"}
              hint="Client aktif"
              tone={pendingClients > 0 ? "warn" : "ok"}
              href="/admin/clients"
              sparklineData={spendTrend.length >= 2 ? spendTrend : undefined}
              variant="compact"
            />
          </div>
          <div className="transition-transform duration-200 hover:-translate-y-0.5">
            <HeroKpi
              label="🚨 Alert"
              value={openAlerts}
              icon={<AlertTriangle className="size-5" />}
              sub={criticalAlerts > 0 ? `${criticalAlerts} kritis` : `${warningAlerts} warning`}
              hint={`${openAlerts} open · ${criticalAlerts} urgent`}
              tone={criticalAlerts > 0 ? "bad" : warningAlerts > 20 ? "warn" : "ok"}
              href="/admin/alerts"
              sparklineData={alertTrend.length >= 2 ? alertTrend : undefined}
              variant="compact"
            />
          </div>
          <div className="transition-transform duration-200 hover:-translate-y-0.5">
            <HeroKpi
              label="✅ Approval"
              value={pendingApprovals}
              icon={<ListTodo className="size-5" />}
              sub={stalePending > 0 ? `${stalePending} lewat SLA` : "Semua on-time"}
              hint="Butuh approval Boss"
              tone={stalePending > 0 ? "warn" : "ok"}
              href="/admin/queues?status=pending"
              sparklineData={queueTrend.length >= 2 ? queueTrend : undefined}
              variant="compact"
            />
          </div>
          <div className="transition-transform duration-200 hover:-translate-y-0.5">
            <HeroKpi
              label="⚙️ Worker"
              value={`${healthyPct}%`}
              icon={<Cpu className="size-5" />}
              sub={problemWorkers > 0 ? `${problemWorkers} perlu dicek` : "Semua aktif"}
              hint={`${workerCounts.success}/${activeWorkers} aktif`}
              tone={healthyPct >= 95 ? "ok" : healthyPct >= 80 ? "warn" : "bad"}
              href="/admin/workers"
              variant="compact"
            />
          </div>
        </div>
      </div>

      {/* ─── 4. QUICK ACTIONS (compact pill bar) ────────────────── */}
      <DashboardQuickActions
        pendingApprovals={pendingApprovals}
        openAlerts={openAlerts}
      />

      {/* ─── 5. TOP PROBLEMATIC CLIENTS ──────────────────────────── */}
      <ComponentErrorBoundary componentName="TopProblemClients">
        <TopProblemClients clients={data?.divisionsAndClients ?? []} />
      </ComponentErrorBoundary>

      {/* ─── 6. SPEND + QUEUE SUMMARY (side by side) ──────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ComponentErrorBoundary componentName="SpendSummary">
            <SpendSummary
              clients={data?.divisionsAndClients ?? []}
              chart={data?.chart_data ?? []}
            />
          </ComponentErrorBoundary>
        </div>
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ListTodo className="size-4 text-muted-foreground" />
                  Antrian per Area
                </CardTitle>
                <CardDescription className="mt-0.5">
                  {pendingApprovals} pending · {cpList.length} area
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <ComponentErrorBoundary componentName="QueueSummary" compact>
              <QueueSummary items={data?.approvalQueue} />
            </ComponentErrorBoundary>
          </CardContent>
        </Card>
      </div>

      {/* ─── 8. SYSTEM HEALTH + WORKERS + DIVISIONS ──────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ComponentErrorBoundary componentName="SystemHealthCard">
          <SystemHealthCard
            score={healthScore}
            controlPoints={
              (data?.controlPoints?.items ?? []) as Array<{
                key: string;
                label: string;
                status: string;
                metrics?: Record<string, number | string>;
                summary?: string;
              }>
            }
            overallLabel={data?.controlPoints?.overallLabel}
          />
        </ComponentErrorBoundary>
        <ComponentErrorBoundary componentName="WorkerStatusBreakdown">
          <WorkerStatusBreakdown counts={workerCounts} />
        </ComponentErrorBoundary>
        <ComponentErrorBoundary componentName="DivisionHealthCard">
          <DivisionHealthCard divisionHealth={data?.division_health ?? {}} />
        </ComponentErrorBoundary>
      </div>

      {/* ─── 9. AI QUARTET: BRAIN + LEARNING + WINNING + HEARTBEAT ─────────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <ComponentErrorBoundary componentName="AiBrainCard">
          <Suspense fallback={<AiTrioCardSkeleton />}>
            <AiBrainCard />
          </Suspense>
        </ComponentErrorBoundary>
        <ComponentErrorBoundary componentName="AiLearningCard">
          <Suspense fallback={<AiTrioCardSkeleton />}>
            <AiLearningCard />
          </Suspense>
        </ComponentErrorBoundary>
        <ComponentErrorBoundary componentName="WinningCampaignsMini">
          <Suspense fallback={<AiTrioCardSkeleton />}>
            <WinningCampaignsMini />
          </Suspense>
        </ComponentErrorBoundary>
        <ComponentErrorBoundary componentName="HeartbeatCard">
          <Suspense fallback={<AiTrioCardSkeleton />}>
            <HeartbeatCard />
          </Suspense>
        </ComponentErrorBoundary>
      </div>

      {/* ─── 10. CLIENT INSIGHTS + ALERTS FEED ────────────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ComponentErrorBoundary componentName="ClientInsightsCard">
          <Suspense fallback={<ClientInsightsSkeleton />}>
            <ClientInsightsCard />
          </Suspense>
        </ComponentErrorBoundary>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <AlertTriangle className="size-4 text-muted-foreground" />
                  Alert Terbaru
                </CardTitle>
                <CardDescription className="mt-0.5">
                  {openAlerts} total · 5 terakhir
                </CardDescription>
              </div>
              <Button asChild variant="ghost" size="sm" className="text-xs">
                <Link href="/admin/alerts">
                  Semua <ArrowRight className="ml-1 size-3" />
                </Link>
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <ComponentErrorBoundary componentName="AlertsFeed" compact>
              <AlertsFeed items={data?.recent_alerts} />
            </ComponentErrorBoundary>
          </CardContent>
        </Card>
      </div>

      {/* ─── 11. LIVE ACTIVITY (full width) ──────────────────────── */}
      <Collapsible defaultOpen={false}>
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Activity className="size-4 text-muted-foreground" />
                  Live Activity
                </CardTitle>
                <CardDescription className="mt-0.5">
                  Realtime event stream
                </CardDescription>
              </div>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm" className="text-xs">
                  Toggle
                </Button>
              </CollapsibleTrigger>
            </div>
          </CardHeader>
          <CollapsibleContent>
            <CardContent>
              <LiveActivity />
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>
    </div>
    </PageWrapper>
  );
}
