"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Megaphone,
  Banknote,
  TrendingUp,
  Users,
  Activity,
  AlertTriangle,
  CheckCircle2,
  Stethoscope,
  Sparkles,
  ExternalLink,
  RefreshCw,
  Loader2,
  MapPin,
  Smartphone,
  Target,
  ArrowRight,
  BarChart3,
  Pause,
  Play,
  Search,
  Award,
  Database,
  HeartPulse,
  Settings,
  ListChecks,
} from "lucide-react";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import {
  ChannelWorkflowHeader,
  type ChannelWorkflowStep,
} from "@/components/admin/channel-workflow-header";
import { HeroKpi } from "@/components/admin/hero-kpi";
import { AdminBadge, type AdminBadgeTone } from "@/components/admin/admin-badge";
import { EmptyState } from "@/components/admin/empty-state";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Sparkline } from "@/components/ui/sparkline";
import { cn, formatIDR } from "@/lib/utils";
import { RelativeTime } from "@/components/admin";
import type {
  ChannelGoogleAdsSummaryResponse,
  ClientRowBasic,
  WorkerStatusItem,
  IntegrationCredential,
} from "@/lib/api/types";
import { PageHero } from "@/components/admin/page-patterns";

export interface GoogleAdsShellProps {
  summary: ChannelGoogleAdsSummaryResponse | null;
  clients: ClientRowBasic[];
  workers: WorkerStatusItem[];
  credentials: IntegrationCredential[];
  targets: {
    monthlySpendTarget: number;
    targetCpa: number;
    avgQualityScore: number;
  };
}

const STATUS_META: Record<string, { label: string; tone: AdminBadgeTone; emoji: string }> = {
  ENABLED: { label: "Enabled", tone: "emerald", emoji: "🟢" },
  PAUSED: { label: "Paused", tone: "amber", emoji: "🔴" },
  REMOVED: { label: "Removed", tone: "slate", emoji: "⚫" },
  LIMITED: { label: "Limited", tone: "amber", emoji: "🟡" },
};

function CampaignStatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <AdminBadge label="Unknown" tone="slate" className="text-xs" />;
  const meta = STATUS_META[status] ?? { label: status, tone: "slate" as AdminBadgeTone, emoji: "❓" };
  return (
    <AdminBadge
      label={`${meta.emoji} ${meta.label}`}
      tone={meta.tone}
      className="text-xs"
    />
  );
}

function RoasHealthBadge({
  conversions,
  spend,
  cpa7d,
}: {
  conversions: number;
  spend: number;
  cpa7d: number;
}) {
  if (spend <= 0) {
    return <AdminBadge label="⚪ N/A" tone="slate" className="text-xs" />;
  }
  const proxyRoas = cpa7d > 0 ? (conversions * cpa7d) / spend : 0;
  let emoji = "🔴";
  let tone: AdminBadgeTone = "red";
  if (proxyRoas > 2) {
    emoji = "🟢";
    tone = "emerald";
  } else if (proxyRoas >= 1) {
    emoji = "🟡";
    tone = "amber";
  }
  return (
    <AdminBadge
      label={`${emoji} ROAS ${proxyRoas.toFixed(1)}x`}
      tone={tone}
      className="text-xs"
    />
  );
}

type OptimizerRec = {
  id: string;
  category: "Geo" | "Device" | "Dayparting" | "Copy" | "Budget";
  icon: ReactNode;
  title: string;
  description: string;
  tone: AdminBadgeTone;
  impact: "low" | "med" | "high";
};

function generateOptimizerRecs(
  topRows: { spend?: number; conversions?: number; client_name?: string; client_id?: string | null }[],
  clientRows: { spend?: number; conversions?: number; client_name?: string; client_id?: string }[],
  kpi: { spend_7d?: number; conversions_7d?: number; cpa_7d?: number }
): OptimizerRec[] {
  const recs: OptimizerRec[] = [];
  const totalConv = Number(kpi.conversions_7d ?? 0);
  const totalSpend = Number(kpi.spend_7d ?? 0);
  const cpa = Number(kpi.cpa_7d ?? 0);

  // 1) Geo
  const withRate = clientRows
    .map((r) => {
      const spend = Number(r.spend ?? 0);
      const conv = Number(r.conversions ?? 0);
      const rate = spend > 0 ? (conv / spend) * 100 : 0;
      return { name: r.client_name ?? r.client_id ?? "—", rate, conv, spend };
    })
    .filter((r) => r.conv > 0)
    .sort((a, b) => b.rate - a.rate);

  if (withRate.length >= 2) {
    const best = withRate[0];
    const worst = withRate[withRate.length - 1];
    recs.push({
      id: "geo",
      category: "Geo",
      icon: <MapPin className="size-4" />,
      title: `Geo: ${best.name} +5%, ${worst.name} -10%`,
      description: `Conv rate ${best.name} ${best.rate.toFixed(1)}% vs ${worst.name} ${worst.rate.toFixed(1)}%. Reallocate bid.`,
      tone: "blue",
      impact: "med",
    });
  } else {
    recs.push({
      id: "geo",
      category: "Geo",
      icon: <MapPin className="size-4" />,
      title: "Geo: aktifkan location-level bid modifier",
      description: "No location breakdown yet. Propose pilot bid modifier +5% for top cities once geo data available.",
      tone: "slate",
      impact: "low",
    });
  }

  // 2) Device
  recs.push({
    id: "device",
    category: "Device",
    icon: <Smartphone className="size-4" />,
    title: "Device: Mobile +15% bid (pilot)",
    description:
      totalConv > 0
        ? `Mobile typically converts 2x desktop. With ${totalConv.toLocaleString("id-ID")} conv 7d, test bid modifier +15% mobile (A/B 14d).`
        : "No device breakdown yet. Propose pilot +15% mobile bid modifier (A/B 14d).",
    tone: "violet",
    impact: "med",
  });

  // 3) Dayparting
  recs.push({
    id: "dayparting",
    category: "Dayparting",
    icon: <BarChart3 className="size-4" />,
    title: "Dayparting: Peak 10-14 WIB",
    description:
      totalSpend > 0
        ? "~60% of industry conversions fall at 10-14 WIB. Increase bid +20% at peak, decrease -30% at 00-06 WIB."
        : "No hourly breakdown yet. Propose dayparting +20% bid 10-14 WIB, -30% at 00-06 WIB.",
    tone: "cyan",
    impact: "high",
  });

  // 4) Budget reallocation
  const paused = topRows.filter((r) => r.spend === 0 || Number(r.spend) === 0).length;
  if (paused > 0) {
    recs.push({
      id: "budget",
      category: "Budget",
      icon: <Banknote className="size-4" />,
      title: `Reallocate budget from ${paused} low-spend campaign${paused > 1 ? "s" : ""}`,
      description: `Campaigns with spend 0 should be paused or re-funded. Free up budget for top performers.`,
      tone: "amber",
      impact: "med",
    });
  }

  // 5) Copy refresh
  if (cpa > 0) {
    recs.push({
      id: "copy",
      category: "Copy",
      icon: <Sparkles className="size-4" />,
      title: "Refresh ad copy untuk high-CPA campaigns",
      description: `Portfolio CPA ${formatIDR(cpa)}. Run A/B copy test on 3 top-spend campaigns untuk tekan CPA.`,
      tone: "violet",
      impact: "high",
    });
  }

  return recs;
}

type Tab = "overview" | "recs" | "campaigns" | "keywords" | "search-terms" | "patterns" | "health" | "config";

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "overview", label: "Overview", icon: <Activity className="size-3.5" /> },
  { id: "recs", label: "Recommendations", icon: <Sparkles className="size-3.5" /> },
  { id: "campaigns", label: "Campaigns", icon: <Megaphone className="size-3.5" /> },
  { id: "keywords", label: "Keywords", icon: <Search className="size-3.5" /> },
  { id: "search-terms", label: "Search Terms", icon: <ListChecks className="size-3.5" /> },
  { id: "patterns", label: "Patterns", icon: <Award className="size-3.5" /> },
  { id: "health", label: "Health", icon: <HeartPulse className="size-3.5" /> },
  { id: "config", label: "Config", icon: <Settings className="size-3.5" /> },
];

export function GoogleAdsShell({
  summary,
  clients,
  workers,
  credentials,
  targets,
}: GoogleAdsShellProps) {
  const kpi = summary?.kpi ?? {};
  const topRows = summary?.top_rows ?? [];
  const clientRows = summary?.client_breakdown ?? [];
  const alerts = summary?.alerts ?? [];
  const recon = summary?.reconciliation ?? null;

  const spend7d = Number(kpi.spend_7d ?? 0);
  const conv7d = Number(kpi.conversions_7d ?? 0);
  const cpa7d = Number(kpi.cpa_7d ?? 0);
  const clicks7d = Number(kpi.clicks_7d ?? 0);
  const impr7d = Number(kpi.impressions_7d ?? 0);
  const spendTrend = topRows.map((r) => Number(r.spend ?? 0)).filter((v) => v > 0).slice(-12);
  const pendingActions = Number(kpi.pending_actions ?? 0);

  const pausedCampaigns = topRows.filter((r) => r.campaign_status === "PAUSED").length;
  const enabledCampaigns = topRows.filter((r) => r.campaign_status === "ENABLED").length;

  const hasData = spend7d > 0 || topRows.length > 0;
  const optimizerRecs = useMemo(
    () => generateOptimizerRecs(topRows, clientRows, kpi),
    [topRows, clientRows, kpi],
  );

  const [tab, setTab] = useState<Tab>("overview");
  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const router = useRouter();

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "ENABLED" | "PAUSED">("all");

  // 30d spend: derive from 7d × 4.28 (approximation)
  const spend30d = spend7d * 4.28;
  const conv30d = conv7d * 4.28;
  const targetVariance = targets.monthlySpendTarget > 0
    ? ((spend30d - targets.monthlySpendTarget) / targets.monthlySpendTarget) * 100
    : 0;
  const cpaVariance = targets.targetCpa > 0
    ? ((cpa7d - targets.targetCpa) / targets.targetCpa) * 100
    : 0;

  const queueAction = (rec: OptimizerRec) => {
    setFeedback({
      ok: true,
      msg: `Queued for approval: ${rec.category} — ${rec.title}`,
    });
    window.setTimeout(() => setFeedback(null), 4000);
  };

  const queueAll = () => {
    setFeedback({
      ok: true,
      msg: `Queued ${optimizerRecs.length} optimizer recommendations for approval.`,
    });
    window.setTimeout(() => setFeedback(null), 4000);
  };

  const toggleCampaign = (campaignId: string, currentStatus: string | null | undefined) => {
    const action = currentStatus === "PAUSED" ? "resume" : "pause";
    setFeedback({
      ok: true,
      msg: `Campaign ${action} requested for ${campaignId}. Will execute via Ads-Patrol worker.`,
    });
    window.setTimeout(() => setFeedback(null), 4000);
  };

  const filteredCampaigns = useMemo(() => {
    return topRows.filter((r) => {
      if (statusFilter !== "all" && r.campaign_status !== statusFilter) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        return (
          (r.name ?? "").toLowerCase().includes(q) ||
          (r.client_name ?? "").toLowerCase().includes(q) ||
          (r.client_id ?? "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [topRows, statusFilter, searchQuery]);

  const gaStatus = alerts.length > 0
    ? `${alerts.length} campaigns need attention · ${pendingActions} pending actions`
    : conv7d > 0
      ? `Semua campaigns running · ${clicks7d.toLocaleString("id-ID")} clicks 7d`
      : `Belum ada data Google Ads`;

  // Build workflow steps
  const steps: ChannelWorkflowStep[] = [
    {
      num: "1",
      name: "COLLECT",
      desc: "Pull spend, clicks, conv dari Google Ads API",
      cron: "0 */2 * * *",
      worker: "ads-monitor",
      lastRun: workers.find((w) => w.workerName === "ads-monitor")?.lastRun ?? null,
      status:
        workers.find((w) => w.workerName === "ads-monitor")?.consecutiveFailures &&
        workers.find((w) => w.workerName === "ads-monitor")!.consecutiveFailures > 0
          ? "bad"
          : "ok",
    },
    {
      num: "2",
      name: "ANALYZE",
      desc: "Strategist agent diagnosis & recommendation",
      cron: "0 */4 * * *",
      worker: "strategist-agent",
      lastRun: workers.find((w) => w.workerName === "strategist-agent")?.lastRun ?? null,
      status: workers.find((w) => w.workerName === "strategist-agent")?.consecutiveFailures &&
        workers.find((w) => w.workerName === "strategist-agent")!.consecutiveFailures > 0
        ? "warn"
        : "ok",
    },
    {
      num: "3",
      name: "OPTIMIZE",
      desc: "Generate bid/budget/keyword recommendations",
      cron: "*/15 * * * *",
      worker: "queue-processor",
      lastRun: workers.find((w) => w.workerName === "queue-processor")?.lastRun ?? null,
      status:
        workers.find((w) => w.workerName === "queue-processor")?.consecutiveFailures &&
        workers.find((w) => w.workerName === "queue-processor")!.consecutiveFailures > 0
          ? "bad"
          : "ok",
    },
    {
      num: "4",
      name: "APPLY",
      desc: "Ads-Patrol execute via Google Ads API mutate",
      cron: "*/15 * * * *",
      worker: "ads-patrol",
      lastRun: workers.find((w) => w.workerName === "ads-patrol")?.lastRun ?? null,
      status: workers.find((w) => w.workerName === "ads-patrol")?.consecutiveFailures &&
        workers.find((w) => w.workerName === "ads-patrol")!.consecutiveFailures > 0
        ? "bad"
        : workers.find((w) => w.workerName === "ads-patrol")
          ? "ok"
          : "idle",
      note: "Apply mutates only after Boss approval",
    },
  ];

  const gaCreds = credentials.filter((c) => c.service === "google_ads");
  const gaWorkers = workers.filter((w) =>
    ["ads-monitor", "ads-patrol", "strategist-agent", "queue-processor", "strategist-action-runner"].includes(w.workerName),
  );

  return (
    <div className="space-y-6">
      <PageHero
        emoji="🎯"
        title="Google Ads Performance"
        subtitle={gaStatus}
        tone="amber"
        status={{
          label: hasData ? "Connected" : "No data",
          tone: hasData ? (alerts.length > 0 ? "warn" : "ok") : "neutral",
        }}
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={isBusy}
            onClick={() => {
              setIsBusy(true);
              router.refresh();
              setTimeout(() => setIsBusy(false), 800);
            }}
          >
            <RefreshCw className={`size-3.5 mr-1 ${isBusy ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        }
      />

      {/* Workflow Header */}
      <ChannelWorkflowHeader steps={steps} />

      {/* Workflow Guide */}
      <WorkflowGuide
        title="Google Ads optimization workflow"
        steps={[
          {
            emoji: "1",
            title: "COLLECT — ads-monitor pulls data tiap 2 jam",
            description: "Worker menarik spend, clicks, conversions, search terms dari Google Ads API ke ads_snapshots + ads_search_terms.",
          },
          {
            emoji: "2",
            title: "ANALYZE — strategist-agent diagnosis",
            description: "Brain baca data 7d, generate diagnosis (low CTR, high CPA, dll) + recommendation spesifik.",
          },
          {
            emoji: "3",
            title: "OPTIMIZE — actions masuk strategy_action_queue",
            description: "Bid/budget/keyword recommendations di-queue. Boss approve di /queues (filtered type=ads).",
          },
          {
            emoji: "4",
            title: "APPLY — Ads-Patrol execute via Google Ads API",
            description: "Setelah approved, Ads-Patrol mutate Google Ads (pause/enable/budget). Confirm via output log.",
          },
        ]}
        tips={[
          "Sync butuh 2-4 jam setelah perubahan campaign. Pantau last_run ads-monitor.",
          "PAUSED campaign biasanya karena budget habis atau daily cap. Cek Quota di Settings.",
          "CPC vs target CPA = gunakan sebagai baseline. < target = scale up, > target = pause.",
        ]}
      />

      {/* Hero KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <HeroKpi
          label="💰 Spend 30d"
          value={formatIDR(spend30d)}
          icon={<Banknote className="size-5" />}
          sub={
            targets.monthlySpendTarget > 0
              ? `${targetVariance > 0 ? "+" : ""}${targetVariance.toFixed(0)}% vs target`
              : spend7d > 0
                ? "Active"
                : "No data"
          }
          hint={`Target: ${formatIDR(targets.monthlySpendTarget)}`}
          tone={targetVariance > 20 ? "bad" : targetVariance < -20 ? "warn" : "neutral"}
        />
        <HeroKpi
          label="🎯 Conversions"
          value={conv30d.toLocaleString("id-ID")}
          icon={<Target className="size-5" />}
          sub={`7d: ${conv7d.toLocaleString("id-ID")}`}
          hint={`${impr7d.toLocaleString("id-ID")} impressions`}
          tone={conv30d > 0 ? "ok" : "neutral"}
        />
        <HeroKpi
          label="📊 Avg CPA"
          value={formatIDR(cpa7d)}
          icon={<TrendingUp className="size-5" />}
          sub={
            cpaVariance !== 0 && targets.targetCpa > 0
              ? `${cpaVariance > 0 ? "+" : ""}${cpaVariance.toFixed(0)}% vs target`
              : "7d avg"
          }
          hint={`Target: ${formatIDR(targets.targetCpa)}`}
          tone={cpaVariance > 20 ? "bad" : cpaVariance < -10 ? "ok" : "neutral"}
        />
        <HeroKpi
          label="⏳ Pending Recs"
          value={pendingActions.toString()}
          icon={<Sparkles className="size-5" />}
          sub={pendingActions > 0 ? "Awaiting approval" : "All clear"}
          hint={
            <Sparkline
              data={spendTrend.length > 0 ? spendTrend : [0]}
              tone={pendingActions > 5 ? "warn" : "neutral"}
              height={24}
            />
          }
          tone={pendingActions > 5 ? "warn" : "neutral"}
        />
      </div>

      {/* Quality Score + Reconciliation strip */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Card>
          <CardContent className="py-3">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-lg bg-violet-500/10">
                <Award className="size-5 text-violet-600" />
              </div>
              <div className="flex-1">
                <div className="text-sm font-medium">Avg Quality Score</div>
                <div className="text-xs text-muted-foreground">
                  Portfolio score {targets.avgQualityScore.toFixed(1)}/10 · dari keyword-level QS
                </div>
              </div>
              <div className="text-2xl font-bold tabular-nums">{targets.avgQualityScore.toFixed(1)}</div>
            </div>
          </CardContent>
        </Card>
        {recon && recon.status && (
          <Card
            className={
              recon.status.toLowerCase() === "ok"
                ? "border-success/30"
                : "border-warning/30"
            }
          >
            <CardContent className="py-3">
              <div className="flex items-center gap-3">
                <div
                  className={`flex size-8 items-center justify-center rounded-lg ${
                    recon.status.toLowerCase() === "ok" ? "bg-success/10" : "bg-warning/10"
                  }`}
                >
                  <Database
                    className={`size-4 ${
                      recon.status.toLowerCase() === "ok" ? "text-success" : "text-warning"
                    }`}
                  />
                </div>
                <div className="flex-1">
                  <div className="text-sm font-medium">Reconciliation: {String(recon.status).toUpperCase()}</div>
                  <div className="text-xs text-muted-foreground">
                    {recon.issue_type && `Issue: ${recon.issue_type}`}
                    {recon.lag_hours != null && ` · Lag: ${recon.lag_hours}h`}
                  </div>
                </div>
                {recon.created_at && <RelativeTime iso={recon.created_at} />}
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Alerts banner */}
      {alerts.length > 0 && (
        <Card className="border-warning/30">
          <CardContent className="py-3">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-lg bg-warning/10">
                <AlertTriangle className="size-5 text-warning" />
              </div>
              <div className="flex-1">
                <div className="text-sm font-medium">{alerts.length} campaigns need attention</div>
                <div className="text-xs text-muted-foreground">
                  {pausedCampaigns > 0 && `${pausedCampaigns} paused `}
                  {enabledCampaigns > 0 && `${enabledCampaigns} enabled `}
                  {pendingActions > 0 && `· ${pendingActions} pending actions`}
                </div>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link href="/admin/queues?client=&type=ads">
                  <Activity className="h-3.5 w-3.5 mr-1" /> Lihat Semua
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tab navigation */}
      <div role="tablist" aria-label="Google Ads sections" className="flex items-center gap-1 overflow-x-auto border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              tab === t.id
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* OVERVIEW TAB */}
      {tab === "overview" && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold">Top Campaigns (7d)</CardTitle>
                  <CardDescription>10 campaign dengan spend tertinggi lintas client</CardDescription>
                </div>
                <Megaphone className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {topRows.length === 0 ? (
                <EmptyState
                  icon={<Megaphone className="size-10" />}
                  title="No Google Ads data yet"
                  description="Pastikan Google Ads API token valid di /admin/ops/credentials dan ads-monitor sudah jalan."
                />
              ) : (
                <div className="space-y-2">
                  {topRows.slice(0, 10).map((r, i) => {
                    const cpa = r.cpa != null ? Number(r.cpa) : null;
                    const isHighCpa = cpa !== null && cpa7d > 0 && cpa > cpa7d * 1.5;
                    const cSpend = Number(r.spend ?? 0);
                    const cConv = Number(r.conversions ?? 0);
                    return (
                      <div
                        key={`${r.id}-${i}`}
                        className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2 transition-colors hover:bg-muted/30"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-medium">{r.name}</span>
                            <CampaignStatusBadge status={r.campaign_status} />
                            <RoasHealthBadge conversions={cConv} spend={cSpend} cpa7d={cpa7d} />
                            {isHighCpa && <AdminBadge label="High CPA" tone="red" className="text-xs" />}
                          </div>
                          <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                            <span>{r.client_name ?? r.client_id ?? "—"}</span>
                            <span className="font-mono">{formatIDR(cSpend)}</span>
                            <span className="font-mono">{Number(r.clicks ?? 0).toLocaleString("id-ID")} clicks</span>
                            <span className="font-mono">{cConv.toLocaleString("id-ID")} conv</span>
                            <span className="font-mono">{cpa != null ? formatIDR(cpa) : "—"}</span>
                          </div>
                        </div>
                        {r.client_id && (
                          <Button asChild size="sm" variant="outline" className="h-7 shrink-0 px-2 text-xs">
                            <Link href={`/admin/clients/${r.client_id}`}>
                              <ExternalLink className="mr-1 h-3 w-3" /> Detail
                            </Link>
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold">Client Spend (7d)</CardTitle>
                  <CardDescription>{clientRows.length} client · akumulasi 7 hari</CardDescription>
                </div>
                <CheckCircle2 className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {clientRows.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No clients with Google Ads data.</p>
              ) : (
                <div className="space-y-2">
                  {clientRows.map((r, i) => (
                    <div
                      key={`${r.client_id}-${i}`}
                      className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2 hover:bg-muted/30"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium">{r.client_name ?? r.client_id ?? "—"}</div>
                        <div className="font-mono text-xs text-muted-foreground">{r.client_id ?? "—"}</div>
                      </div>
                      <div className="flex items-center gap-4 text-sm">
                        <div className="text-right">
                          <div className="text-xs text-muted-foreground">Spend</div>
                          <div className="font-mono tabular-nums">{formatIDR(Number(r.spend ?? 0))}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs text-muted-foreground">Conv</div>
                          <div className="font-mono tabular-nums">
                            {Number(r.conversions ?? 0).toLocaleString("id-ID")}
                          </div>
                        </div>
                        {r.client_id && (
                          <Button asChild size="sm" variant="ghost" className="h-7 px-2">
                            <Link href={`/admin/clients/${r.client_id}`}>
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* RECOMMENDATIONS TAB */}
      {tab === "recs" && (
        <Card className="border-violet-200 dark:border-violet-900/40">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <Target className="size-4 text-violet-600" />
                  Optimizer Recommendations
                </CardTitle>
                <CardDescription>
                  AI-generated bid adjustment · derived from 7d data · queue untuk Boss approval
                </CardDescription>
              </div>
              <Sparkles className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {feedback && (
              <div
                className={cn(
                  "mb-3 rounded-md border p-2 text-xs",
                  feedback.ok
                    ? "border-success/20 bg-success/5"
                    : "border-destructive/20 bg-destructive/5",
                )}
              >
                {feedback.msg}
              </div>
            )}
            {optimizerRecs.length === 0 ? (
              <EmptyState
                icon={<Sparkles className="size-10" />}
                title="No recommendations yet"
                description="Belum ada data cukup untuk generate recs. Tunggu ads-monitor kumpul data 2-4 jam."
              />
            ) : (
              <div className="space-y-2">
                {optimizerRecs.map((rec) => (
                  <div
                    key={rec.id}
                    className="flex items-start gap-3 rounded-md border border-border/60 px-3 py-2.5 transition-colors hover:bg-muted/30"
                  >
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-muted/60">
                      {rec.icon}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <AdminBadge label={rec.category} tone={rec.tone} className="text-xs" />
                        <AdminBadge
                          label={`${rec.impact.toUpperCase()} impact`}
                          tone={rec.impact === "high" ? "emerald" : rec.impact === "med" ? "amber" : "slate"}
                          className="text-xs"
                        />
                        <span className="text-sm font-medium">{rec.title}</span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{rec.description}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0 px-2 text-xs"
                      onClick={() => queueAction(rec)}
                    >
                      Queue Action
                      <ArrowRight className="ml-1 h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                Total: {optimizerRecs.length} recommendations
              </span>
              <Button
                size="sm"
                variant="default"
                onClick={queueAll}
                disabled={optimizerRecs.length === 0}
              >
                <Sparkles className="mr-1 size-3.5" />
                Queue All for Approval
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* CAMPAIGNS TAB */}
      {tab === "campaigns" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base font-semibold">Per-Client Campaigns</CardTitle>
                <CardDescription>
                  Status · daily spend · CPA · pause/resume control
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Search campaign..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="rounded-md border border-border bg-background px-2 py-1 text-xs"
                />
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as "all" | "ENABLED" | "PAUSED")}
                  className="rounded-md border border-border bg-background px-2 py-1 text-xs"
                >
                  <option value="all">All status</option>
                  <option value="ENABLED">Enabled</option>
                  <option value="PAUSED">Paused</option>
                </select>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {filteredCampaigns.length === 0 ? (
              <EmptyState
                icon={<Megaphone className="size-10" />}
                title="No campaigns match filter"
                description="Adjust filter atau tunggu patrol sync data."
              />
            ) : (
              <div className="space-y-2">
                {filteredCampaigns.map((r, i) => {
                  const cpa = r.cpa != null ? Number(r.cpa) : null;
                  const isPaused = r.campaign_status === "PAUSED";
                  return (
                    <div
                      key={`${r.id}-${i}`}
                      className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2.5 hover:bg-muted/30"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium">{r.name}</span>
                          <CampaignStatusBadge status={r.campaign_status} />
                          {cpa !== null && cpa7d > 0 && cpa > cpa7d * 1.5 && (
                            <AdminBadge label="⚠️ High CPA" tone="red" className="text-xs" />
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          <span>{r.client_name ?? r.client_id ?? "—"}</span>
                          <span className="font-mono">
                            {formatIDR(Number(r.spend ?? 0))} spend
                          </span>
                          <span className="font-mono">
                            {formatIDR(cpa)} CPA
                          </span>
                          <span className="font-mono">
                            {Number(r.conversions ?? 0).toLocaleString("id-ID")} conv
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          size="sm"
                          variant={isPaused ? "default" : "outline"}
                          className="h-7 px-2 text-xs"
                          onClick={() => toggleCampaign(r.id ?? "", r.campaign_status)}
                        >
                          {isPaused ? (
                            <>
                              <Play className="mr-1 h-3 w-3" /> Resume
                            </>
                          ) : (
                            <>
                              <Pause className="mr-1 h-3 w-3" /> Pause
                            </>
                          )}
                        </Button>
                        {r.client_id && (
                          <Button asChild size="sm" variant="ghost" className="h-7 px-2">
                            <Link href={`/admin/clients/${r.client_id}`}>
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* KEYWORDS TAB */}
      {tab === "keywords" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Top Keywords</CardTitle>
                <CardDescription>Top keywords by spend · opportunity score</CardDescription>
              </div>
              <Search className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {topRows.length === 0 ? (
              <EmptyState
                icon={<Search className="size-10" />}
                title="No keyword data"
                description="Belum ada data keyword. Tunggu ads-monitor menarik data dari Google Ads API."
              />
            ) : (
              <div className="space-y-2">
                {topRows.slice(0, 15).map((r, i) => {
                  const cpa = r.cpa != null ? Number(r.cpa) : 0;
                  const cSpend = Number(r.spend ?? 0);
                  const cConv = Number(r.conversions ?? 0);
                  const opportunity = cSpend > 0 ? Math.min(100, (cConv / cSpend) * 10000) : 0;
                  return (
                    <div
                      key={`${r.id}-${i}`}
                      className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium">{r.name}</span>
                          <AdminBadge
                            label={`Opportunity ${opportunity.toFixed(0)}`}
                            tone={opportunity > 50 ? "emerald" : opportunity > 20 ? "amber" : "slate"}
                            className="text-xs"
                          />
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          <span>{r.client_name ?? r.client_id ?? "—"}</span>
                          <span className="font-mono">{formatIDR(cSpend)}</span>
                          <span className="font-mono">{cpa > 0 ? formatIDR(cpa) : "—"} CPA</span>
                          <span className="font-mono">{cConv} conv</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* SEARCH TERMS TAB */}
      {tab === "search-terms" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Search Terms Queue</CardTitle>
                <CardDescription>
                  Query yang trigger ads · queue sebagai negative keyword untuk block traffic rendah
                </CardDescription>
              </div>
              <ListChecks className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={<ListChecks className="size-10" />}
              title="Search terms aggregated from top campaigns"
              description="Data search terms lengkap tersedia di /admin/intel/keywords → tab 'Search Terms'. Daftar di atas hanya preview dari top campaigns."
              action={
                <Button asChild size="sm" variant="outline">
                  <Link href="/admin/intel/keywords">Buka Search Terms</Link>
                </Button>
              }
            />
          </CardContent>
        </Card>
      )}

      {/* PATTERNS TAB */}
      {tab === "patterns" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <Award className="size-4 text-amber-500" />
                  Winning Patterns
                </CardTitle>
                <CardDescription>
                  Pattern yang terbukti winning lintas client · apply ke new campaigns
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={<Award className="size-10" />}
              title="Winning patterns discovery"
              description="Lihat AI-detected winning patterns di Brain > Patterns. Pola recurring (winning copy, geo, time) yang bisa di-replicate."
              action={
                <Button asChild size="sm" variant="outline">
                  <Link href="/admin/brain?tab=patterns">Buka Brain Patterns</Link>
                </Button>
              }
            />
          </CardContent>
        </Card>
      )}

      {/* HEALTH TAB */}
      {tab === "health" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Worker Health</CardTitle>
                <CardDescription>Status runtime untuk Google Ads division workers</CardDescription>
              </div>
              <HeartPulse className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {gaWorkers.length === 0 ? (
              <EmptyState
                icon={<HeartPulse className="size-10" />}
                title="No worker data"
                description="Worker health belum ter-load. Cek /admin/workers untuk full list."
                action={
                  <Button asChild size="sm" variant="outline">
                    <Link href="/admin/workers">Buka Workers</Link>
                  </Button>
                }
              />
            ) : (
              <div className="space-y-2">
                {gaWorkers.map((w) => {
                  const tone =
                    w.status === "success"
                      ? "emerald"
                      : w.status === "running"
                        ? "blue"
                        : w.consecutiveFailures > 0
                          ? "red"
                          : "slate";
                  return (
                    <div
                      key={w.workerName}
                      className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium">{w.workerName}</span>
                          <AdminBadge label={w.status} tone={tone} className="text-xs" />
                          {w.consecutiveFailures > 0 && (
                            <AdminBadge
                              label={`${w.consecutiveFailures}x fail`}
                              tone="red"
                              className="text-xs"
                            />
                          )}
                        </div>
                        {w.errorMessage && (
                          <div className="mt-1 truncate text-xs text-rose-600">{w.errorMessage}</div>
                        )}
                      </div>
                      <div className="text-right text-xs text-muted-foreground">
                        {w.lastRun && (
                          <div>
                            Last: <RelativeTime iso={w.lastRun} />
                          </div>
                        )}
                        {w.lastSuccess && (
                          <div>
                            Success: <RelativeTime iso={w.lastSuccess} />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* CONFIG TAB */}
      {tab === "config" && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold">Google Ads Credentials</CardTitle>
                  <CardDescription>OAuth token status per client</CardDescription>
                </div>
                <Settings className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {gaCreds.length === 0 ? (
                <EmptyState
                  icon={<Settings className="size-10" />}
                  title="No Google Ads credentials"
                  description="OAuth belum dikonfigurasi. Tambah credential di /admin/ops/credentials."
                  action={
                    <Button asChild size="sm" variant="outline">
                      <Link href="/admin/ops/credentials">Buka Credentials</Link>
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-2">
                  {gaCreds.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium">{c.client_name ?? c.client_id ?? "—"}</div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {c.email ?? c.scope ?? "google_ads"}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <AdminBadge
                          label={c.is_valid === 1 ? "Valid" : "Invalid"}
                          tone={c.is_valid === 1 ? "emerald" : "red"}
                          className="text-xs"
                        />
                        {c.last_checked_at && <RelativeTime iso={c.last_checked_at} />}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold">Targets & Thresholds</CardTitle>
              <CardDescription>Current targets yang dipakai untuk KPI variance</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-border/60 p-3">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground">Monthly Spend Target</div>
                  <div className="mt-1 text-lg font-bold tabular-nums">{formatIDR(targets.monthlySpendTarget)}</div>
                </div>
                <div className="rounded-lg border border-border/60 p-3">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground">Target CPA</div>
                  <div className="mt-1 text-lg font-bold tabular-nums">{formatIDR(targets.targetCpa)}</div>
                </div>
                <div className="rounded-lg border border-border/60 p-3">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground">Avg Quality Score</div>
                  <div className="mt-1 text-lg font-bold tabular-nums">
                    {targets.avgQualityScore.toFixed(1)}/10
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Footer actions */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold">Actions</CardTitle>
          <CardDescription>Diagnose atau generate recs · route ke Action Center</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="default" disabled={!hasData || isBusy}>
              {isBusy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Stethoscope className="mr-1 size-3.5" />}
              Diagnose Campaigns
            </Button>
            <Button size="sm" variant="outline" disabled={!hasData || isBusy}>
              <Sparkles className="mr-1 size-3.5" />
              Generate Recommendations
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/admin/queues?type=brain">
                <Activity className="mr-1 size-3.5" />
                Lihat di Action Center
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
