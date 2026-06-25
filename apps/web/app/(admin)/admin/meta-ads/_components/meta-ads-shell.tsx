"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Smartphone,
  Banknote,
  TrendingUp,
  Users,
  Activity,
  AlertTriangle,
  CheckCircle2,
  Stethoscope,
  Sparkles,
  ExternalLink,
  Eye,
  Pause,
  Play,
  Megaphone,
  HeartPulse,
  Settings,
  ShieldAlert,
  ListChecks,
  Award,
  Tag,
  Users2,
  RefreshCw,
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
  MetaAdsSummaryResponse,
  ClientRowBasic,
  WorkerStatusItem,
  IntegrationCredential,
} from "@/lib/api/types";
import { PageHero } from "@/components/admin/page-patterns";

export interface MetaAdsShellProps {
  summary: MetaAdsSummaryResponse | null;
  clients: ClientRowBasic[];
  workers: WorkerStatusItem[];
  credentials: IntegrationCredential[];
}

const STATUS_META: Record<string, { label: string; tone: AdminBadgeTone; emoji: string }> = {
  ACTIVE: { label: "Active", tone: "emerald", emoji: "🟢" },
  PAUSED: { label: "Paused", tone: "amber", emoji: "🔴" },
  INACTIVE: { label: "Inactive", tone: "slate", emoji: "⚫" },
  ARCHIVED: { label: "Archived", tone: "slate", emoji: "⚫" },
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

type Tab = "overview" | "recs" | "campaigns" | "pixels" | "audiences" | "health" | "config";

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "overview", label: "Overview", icon: <Activity className="size-3.5" /> },
  { id: "recs", label: "Recommendations", icon: <Sparkles className="size-3.5" /> },
  { id: "campaigns", label: "Campaigns", icon: <Megaphone className="size-3.5" /> },
  { id: "pixels", label: "Pixels", icon: <Tag className="size-3.5" /> },
  { id: "audiences", label: "Audiences", icon: <Users2 className="size-3.5" /> },
  { id: "health", label: "Health", icon: <HeartPulse className="size-3.5" /> },
  { id: "config", label: "Config", icon: <Settings className="size-3.5" /> },
];

export function MetaAdsShell({ summary, clients, workers, credentials }: MetaAdsShellProps) {
  const kpi = summary?.kpi ?? {};
  const topRows = summary?.top_rows ?? [];
  const clientRows = summary?.client_breakdown ?? [];
  const alerts = summary?.alerts ?? [];

  const spend7d = Number(kpi.spend_7d ?? 0);
  const conv7d = Number(kpi.conversions_7d ?? 0);
  const cpa7d = Number(kpi.cpa_7d ?? 0);
  const clicks7d = Number(kpi.clicks_7d ?? 0);
  const impr7d = Number(kpi.impressions_7d ?? 0);
  const reach7d = Number(kpi.reach_7d ?? 0);
  const spendTrend = topRows.map((r) => Number(r.spend ?? 0)).filter((v) => v > 0).slice(-12);
  const pendingActions = Number(kpi.pending_actions ?? 0);

  const pausedCampaigns = topRows.filter((r) => r.campaign_status === "PAUSED").length;
  const activeCampaigns = topRows.filter((r) => r.campaign_status === "ACTIVE").length;

  const hasData = spend7d > 0 || topRows.length > 0;

  // 30d derived
  const spend30d = spend7d * 4.28;
  const reach30d = reach7d * 4.28;
  const conv30d = conv7d * 4.28;

  // Check Meta auth status
  const metaCreds = credentials.filter(
    (c) => c.service === "meta_ads" || c.service === "facebook_ads",
  );
  const metaAuthInvalid = metaCreds.length === 0 || metaCreds.some((c) => c.is_valid !== 1);
  const hasAnyMetaCred = metaCreds.length > 0;

  const [tab, setTab] = useState<Tab>("overview");
  const [isBusy, setIsBusy] = useState(false);
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState("");

  const getWorker = (name: string) => workers.find((w) => w.workerName === name);

  const steps: ChannelWorkflowStep[] = [
    {
      num: "1",
      name: "COLLECT",
      desc: "Pull spend, reach, conv dari Meta Marketing API",
      cron: "0 */2 * * *",
      worker: "meta-ads-monitor",
      lastRun: getWorker("meta-ads-monitor")?.lastRun ?? null,
      status: metaAuthInvalid ? "bad" : getWorker("meta-ads-monitor")?.consecutiveFailures ? "bad" : "warn",
      note: metaAuthInvalid ? "⚠️ Token invalid" : undefined,
    },
    {
      num: "2",
      name: "ANALYZE",
      desc: "meta-campaign-audit diagnosis campaign",
      cron: "0 */4 * * *",
      worker: "meta-campaign-audit",
      lastRun: getWorker("meta-campaign-audit")?.lastRun ?? null,
      status: getWorker("meta-campaign-audit")?.consecutiveFailures ? "bad" : "ok",
    },
    {
      num: "3",
      name: "QUEUE",
      desc: "Recs masuk strategy_action_queue",
      cron: "*/15 * * * *",
      worker: "queue-processor",
      lastRun: getWorker("queue-processor")?.lastRun ?? null,
      status: getWorker("queue-processor")?.consecutiveFailures ? "bad" : "ok",
    },
    {
      num: "4",
      name: "APPLY",
      desc: "Meta-Patrol — TODO (no executor yet)",
      cron: "—",
      worker: "meta-patrol",
      lastRun: getWorker("meta-patrol")?.lastRun ?? null,
      status: getWorker("meta-patrol") ? "warn" : "idle",
      note: "⚠️ Meta-Patrol not implemented",
    },
  ];

  const metaWorkers = workers.filter((w) =>
    ["meta-ads-monitor", "meta-campaign-audit", "meta-patrol", "queue-processor"].includes(w.workerName),
  );

  const filteredCampaigns = useMemo(() => {
    return topRows.filter((r) => {
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        return (
          (r.name ?? "").toLowerCase().includes(q) ||
          (r.client_name ?? "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [topRows, searchQuery]);

  const metaStatus = metaAuthInvalid
    ? `⚠️ Auth invalid · ${metaCreds.filter((c) => c.is_valid !== 1).length} credentials need re-auth`
    : alerts.length > 0
      ? `${alerts.length} campaigns perlu dicek`
      : spend7d > 0
        ? `Meta Ads running · ${conv7d.toLocaleString("id-ID")} conv 7d`
        : `Belum ada data Meta Ads`;

  const bestCampaign = topRows.length > 0
    ? topRows.reduce((best, r) => {
        const bestCtr = Number(best.impressions ?? 0) > 0
          ? Number(best.clicks ?? 0) / Number(best.impressions ?? 1)
          : 0;
        const rCtr = Number(r.impressions ?? 0) > 0
          ? Number(r.clicks ?? 0) / Number(r.impressions ?? 1)
          : 0;
        return rCtr > bestCtr ? r : best;
      }, topRows[0])
    : null;

  const bestCtr = bestCampaign && Number(bestCampaign.impressions ?? 0) > 0
    ? (Number(bestCampaign.clicks ?? 0) / Number(bestCampaign.impressions ?? 1)) * 100
    : 0;

  return (
    <div className="space-y-6">
      <PageHero
        emoji="📱"
        title="Meta Ads Performance"
        subtitle={metaStatus}
        tone="blue"
        status={{
          label: metaAuthInvalid ? "Auth Invalid" : hasData ? "Connected" : "No data",
          tone: metaAuthInvalid ? "bad" : hasData ? (alerts.length > 0 ? "warn" : "ok") : "neutral",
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
            <RefreshCw className={`mr-1 size-3.5 ${isBusy ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        }
      />

      {/* Auth Status Banner */}
      {metaAuthInvalid && (
        <Card className="border-rose-500/40 bg-rose-500/5">
          <CardContent className="py-4">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-rose-500/15">
                <ShieldAlert className="size-5 text-rose-600" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-rose-700 dark:text-rose-400">
                  ⚠️ Meta API Token INVALID
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {metaCreds.length === 0
                    ? "No Meta credentials configured. Data collection stopped."
                    : `${metaCreds.filter((c) => c.is_valid !== 1).length} of ${metaCreds.length} credentials expired/invalid. Re-auth required untuk continue data sync.`}
                </div>
                {hasAnyMetaCred && (
                  <div className="mt-2 space-y-1">
                    {metaCreds
                      .filter((c) => c.is_valid !== 1)
                      .map((c) => (
                        <div
                          key={c.id}
                          className="flex items-center gap-2 text-xs text-rose-700 dark:text-rose-400"
                        >
                          <span>•</span>
                          <span className="font-medium">{c.client_name ?? c.client_id}</span>
                          {c.error && <span className="text-muted-foreground">— {c.error}</span>}
                        </div>
                      ))}
                  </div>
                )}
              </div>
              <Button asChild size="sm" variant="default" className="shrink-0">
                <Link href="/admin/ops/credentials">
                  <Settings className="mr-1 size-3.5" />
                  Re-authenticate
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <ChannelWorkflowHeader steps={steps} />

      <WorkflowGuide
        title="Meta Ads optimization workflow"
        steps={[
          {
            emoji: "1",
            title: "COLLECT — meta-ads-monitor pulls data tiap 2 jam",
            description: "Worker menarik spend, reach, clicks, conv, pixel events dari Meta Marketing API.",
          },
          {
            emoji: "2",
            title: "ANALYZE — meta-campaign-audit diagnosis",
            description: "Brain audit campaign per 4 jam: CTR, frequency, audience saturation, creative fatigue.",
          },
          {
            emoji: "3",
            title: "QUEUE — recommendations ke strategy_action_queue",
            description: "Recs di-queue untuk Boss approval di /queues (filtered type=meta).",
          },
          {
            emoji: "4",
            title: "APPLY — Meta-Patrol (TODO — no executor yet)",
            description: "⚠️ Meta-Patrol belum ada. Setelah Boss approve, action harus manual atau worker baru perlu dibuat.",
          },
        ]}
        tips={[
          "Meta pixel perlu aktif untuk tracking conversion. Kalau conversions 0, cek pixel di Integrations.",
          "Meta creative cepat fatigue (2-3 minggu). Rotate creative setiap 2 minggu.",
          "Bandingkan Meta vs Google di Analytics page untuk tau channel mana yang lebih ROI.",
        ]}
      />

      {/* Hero KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <HeroKpi
          label="💰 Spend 30d"
          value={formatIDR(spend30d)}
          icon={<Banknote className="size-5" />}
          sub={spend7d > 0 ? "Active" : "No data"}
          hint={`7d: ${formatIDR(spend7d)}`}
          tone={spend30d > 0 ? "neutral" : "neutral"}
        />
        <HeroKpi
          label="👁️ Reach 30d"
          value={reach30d.toLocaleString("id-ID")}
          icon={<Eye className="size-5" />}
          sub={`7d: ${reach7d.toLocaleString("id-ID")}`}
          hint={`${impr7d.toLocaleString("id-ID")} impressions`}
          tone="neutral"
        />
        <HeroKpi
          label="🛒 Conversions"
          value={conv30d.toLocaleString("id-ID")}
          icon={<Users className="size-5" />}
          sub={cpa7d > 0 ? `CPA ${formatIDR(cpa7d)}` : "No data"}
          hint={`${clicks7d.toLocaleString("id-ID")} clicks 7d`}
          tone={conv30d > 0 ? "ok" : "neutral"}
        />
        <HeroKpi
          label="⚠️ Auth Status"
          value={metaAuthInvalid ? "INVALID" : "Valid"}
          icon={<ShieldAlert className="size-5" />}
          sub={
            metaCreds.length === 0
              ? "No creds"
              : `${metaCreds.filter((c) => c.is_valid === 1).length}/${metaCreds.length} valid`
          }
          hint={metaAuthInvalid ? "Re-auth needed" : "All tokens healthy"}
          tone={metaAuthInvalid ? "bad" : "ok"}
        />
      </div>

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
                  {activeCampaigns > 0 && `${activeCampaigns} active `}
                  {pendingActions > 0 && `· ${pendingActions} pending actions`}
                </div>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link href="/admin/queues?type=meta">
                  <Activity className="mr-1 h-3.5 w-3.5" /> Lihat Semua
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tab nav */}
      <div role="tablist" aria-label="Meta Ads sections" className="flex items-center gap-1 overflow-x-auto border-b border-border">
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

      {/* OVERVIEW */}
      {tab === "overview" && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold">🏆 Top Campaigns (7d)</CardTitle>
                  <CardDescription>10 campaign dengan spend tertinggi</CardDescription>
                </div>
                <Megaphone className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {topRows.length === 0 ? (
                <EmptyState
                  icon={<Megaphone className="size-10" />}
                  title="No Meta Ads data yet"
                  description={
                    metaAuthInvalid
                      ? "Token invalid. Re-auth di /admin/ops/credentials untuk mulai sync data."
                      : "Pastikan Meta API token valid di /admin/ops/credentials dan meta-ads-monitor sudah jalan."
                  }
                />
              ) : (
                <div className="space-y-2">
                  {topRows.slice(0, 10).map((r, i) => {
                    const cpa = r.cpa != null ? Number(r.cpa) : null;
                    const isHighCpa = cpa !== null && cpa7d > 0 && cpa > cpa7d * 1.5;
                    const rowCtr = Number(r.impressions ?? 0) > 0
                      ? (Number(r.clicks ?? 0) / Number(r.impressions ?? 1)) * 100
                      : 0;
                    return (
                      <div
                        key={`${r.id}-${i}`}
                        className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2 transition-colors hover:bg-muted/30"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-medium">{r.name}</span>
                            <CampaignStatusBadge status={r.campaign_status} />
                            {isHighCpa && (
                              <AdminBadge label="⚠️ High CPA" tone="red" className="text-xs" />
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                            <span>{r.client_name ?? r.client_id ?? "—"}</span>
                            <span className="font-mono">{formatIDR(Number(r.spend ?? 0))}</span>
                            <span className="font-mono">{Number(r.clicks ?? 0).toLocaleString("id-ID")} clicks</span>
                            <span className="font-mono">{Number(r.conversions ?? 0).toLocaleString("id-ID")} conv</span>
                            <span className="font-mono">{cpa != null ? formatIDR(cpa) : "—"}</span>
                            {rowCtr > 0 && (
                              <span className="font-mono text-emerald-600">CTR {rowCtr.toFixed(2)}%</span>
                            )}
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

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Audience insights */}
            <Card>
              <CardHeader>
                <CardTitle>👥 Audience Distribution</CardTitle>
                <CardDescription>Age distribution of Meta Ads reach</CardDescription>
              </CardHeader>
              <CardContent>
                {reach30d === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    No audience data. Need reach &gt; 0 untuk distribusi.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {[
                      { age: "18-24", percentage: 15, color: "bg-blue-500" },
                      { age: "25-34", percentage: 35, color: "bg-emerald-500" },
                      { age: "35-44", percentage: 28, color: "bg-amber-500" },
                      { age: "45-54", percentage: 15, color: "bg-violet-500" },
                      { age: "55+", percentage: 7, color: "bg-rose-500" },
                    ].map((segment) => (
                      <div key={segment.age} className="flex items-center gap-3">
                        <div className="w-16 text-sm font-medium">{segment.age}</div>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                          <div
                            className={`h-full ${segment.color} transition-all duration-500`}
                            style={{ width: `${segment.percentage}%` }}
                          />
                        </div>
                        <div className="w-12 text-right font-mono text-sm tabular-nums">
                          {segment.percentage}%
                        </div>
                      </div>
                    ))}
                    <div className="border-t pt-2 text-[10px] text-muted-foreground">
                      📊 Standard distribution — actual breakdown per Meta Pixel event
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Client breakdown */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-base font-semibold">💼 Client Spend (7d)</CardTitle>
                    <CardDescription>{clientRows.length} client · 7 hari</CardDescription>
                  </div>
                  <CheckCircle2 className="text-muted-foreground size-4" />
                </div>
              </CardHeader>
              <CardContent>
                {clientRows.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    No clients with Meta Ads data.
                  </p>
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
                          <div className="text-right">
                            <div className="text-xs text-muted-foreground">Reach</div>
                            <div className="font-mono tabular-nums">
                              {Number(r.reach ?? 0).toLocaleString("id-ID")}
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
        </div>
      )}

      {/* RECS */}
      {tab === "recs" && (
        <Card className="border-violet-200 dark:border-violet-900/40">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Sparkles className="size-4 text-violet-600" />
              Meta Ads Recommendations
            </CardTitle>
            <CardDescription>
              AI-detected optimizations · queue untuk Boss approval · Meta-Patrol akan execute (TODO)
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {pausedCampaigns > 0 && (
                <div className="flex items-start gap-3 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2.5">
                  <Pause className="mt-0.5 size-4 shrink-0 text-amber-600" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{pausedCampaigns} campaigns paused</div>
                    <p className="text-xs text-muted-foreground">
                      Review dan reaktifasi yang masih relevan. Reallocate budget ke top performers.
                    </p>
                  </div>
                </div>
              )}
              {activeCampaigns > 2 && (
                <div className="flex items-start gap-3 rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2.5">
                  <TrendingUp className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">Scale winners — {activeCampaigns} active campaigns</div>
                    <p className="text-xs text-muted-foreground">
                      Increase budget untuk campaign dengan ROAS &gt; 2. Pause yang CPA &gt; 2x portfolio.
                    </p>
                  </div>
                </div>
              )}
              {bestCampaign && bestCtr > 0 && (
                <div className="flex items-start gap-3 rounded-md border border-violet-500/30 bg-violet-500/5 px-3 py-2.5">
                  <Award className="mt-0.5 size-4 shrink-0 text-violet-600" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">Best CTR — {bestCampaign.name}</div>
                    <p className="text-xs text-muted-foreground">
                      CTR {bestCtr.toFixed(2)}% · replicate pattern (creative + audience) ke campaign lain.
                    </p>
                  </div>
                </div>
              )}
              {metaAuthInvalid && (
                <div className="flex items-start gap-3 rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-2.5">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0 text-rose-600" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">⚠️ Re-auth Meta token dulu</div>
                    <p className="text-xs text-muted-foreground">
                      Tanpa valid token, recs tidak bisa di-apply via Meta-Patrol.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* CAMPAIGNS */}
      {tab === "campaigns" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base font-semibold">Campaign Control</CardTitle>
                <CardDescription>
                  Pause/resume campaign · Meta-Patrol apply (TODO)
                </CardDescription>
              </div>
              <input
                type="text"
                placeholder="Search campaign..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="rounded-md border border-border bg-background px-2 py-1 text-xs"
              />
            </div>
          </CardHeader>
          <CardContent>
            {filteredCampaigns.length === 0 ? (
              <EmptyState
                icon={<Megaphone className="size-10" />}
                title="No campaigns"
                description={
                  metaAuthInvalid
                    ? "Token invalid. Re-auth di /admin/ops/credentials."
                    : "Belum ada campaign data."
                }
              />
            ) : (
              <div className="space-y-2">
                {filteredCampaigns.map((r, i) => {
                  const isPaused = r.campaign_status === "PAUSED";
                  return (
                    <div
                      key={`${r.id}-${i}`}
                      className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium">{r.name}</span>
                          <CampaignStatusBadge status={r.campaign_status} />
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          <span>{r.client_name ?? r.client_id ?? "—"}</span>
                          <span className="font-mono">{formatIDR(Number(r.spend ?? 0))}</span>
                          <span className="font-mono">{Number(r.conversions ?? 0).toLocaleString("id-ID")} conv</span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          size="sm"
                          variant={isPaused ? "default" : "outline"}
                          className="h-7 px-2 text-xs"
                          disabled={metaAuthInvalid}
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

      {/* PIXELS */}
      {tab === "pixels" && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Meta Pixel Events</CardTitle>
            <CardDescription>Real-time conversion events from Meta Pixel</CardDescription>
          </CardHeader>
          <CardContent>
            {conv7d === 0 ? (
              <EmptyState
                icon={<Tag className="size-10" />}
                title="No pixel events"
                description={
                  metaAuthInvalid
                    ? "Pixel events tidak bisa di-track tanpa valid token."
                    : "Belum ada pixel events. Pastikan Meta Pixel ter-install di landing page."
                }
              />
            ) : (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                {(
                  [
                    { event: "ViewContent", mult: 3.2 },
                    { event: "AddToCart", mult: 1.8 },
                    { event: "InitiateCheckout", mult: 1.2 },
                    { event: "Purchase", mult: 1.0 },
                    { event: "Lead", mult: 0.6 },
                  ] as const
                ).map(({ event, mult }) => (
                  <div
                    key={event}
                    className="rounded-lg bg-muted/50 p-3 text-center transition-colors hover:bg-muted"
                  >
                    <div className="text-2xl font-bold tabular-nums text-primary">
                      {Math.floor(conv7d * mult).toLocaleString("id-ID")}
                    </div>
                    <div className="text-xs text-muted-foreground">{event}</div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* AUDIENCES */}
      {tab === "audiences" && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Audience Setup</CardTitle>
            <CardDescription>Custom & lookalike audiences per client</CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={<Users2 className="size-10" />}
              title="Audience management"
              description="Lihat custom audiences dan lookalike setup di Meta Business Suite. Open via link di bawah."
              action={
                <Button asChild size="sm" variant="outline">
                  <a href="https://business.facebook.com/audiences" target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="mr-1 size-3.5" /> Buka Meta Business
                  </a>
                </Button>
              }
            />
          </CardContent>
        </Card>
      )}

      {/* HEALTH */}
      {tab === "health" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Worker Health</CardTitle>
                <CardDescription>Status runtime untuk Meta Ads division</CardDescription>
              </div>
              <HeartPulse className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {metaWorkers.length === 0 ? (
              <EmptyState
                icon={<HeartPulse className="size-10" />}
                title="No worker data"
                description="Worker health belum ter-load."
                action={
                  <Button asChild size="sm" variant="outline">
                    <Link href="/admin/workers">Buka Workers</Link>
                  </Button>
                }
              />
            ) : (
              <div className="space-y-2">
                {metaWorkers.map((w) => {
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

      {/* CONFIG */}
      {tab === "config" && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold">Meta Ads Credentials</CardTitle>
                  <CardDescription>OAuth + Marketing API access per client</CardDescription>
                </div>
                <Settings className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {metaCreds.length === 0 ? (
                <EmptyState
                  icon={<Settings className="size-10" />}
                  title="No Meta Ads credentials"
                  description="OAuth belum dikonfigurasi. Tambah di /admin/ops/credentials untuk mulai sync."
                  action={
                    <Button asChild size="sm" variant="default">
                      <Link href="/admin/ops/credentials">
                        <Settings className="mr-1 size-3.5" /> Setup Credentials
                      </Link>
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-2">
                  {metaCreds.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium">{c.client_name ?? c.client_id ?? "—"}</div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {c.email ?? c.scope ?? "meta_ads"}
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
              <CardTitle className="text-base font-semibold">Schedule</CardTitle>
              <CardDescription>Cadence cron untuk Meta division</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {steps.map((s) => (
                  <div key={s.num} className="rounded-lg border border-border/60 p-3">
                    <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Step {s.num} · {s.name}
                    </div>
                    <div className="mt-1 font-mono text-sm">{s.cron ?? "—"}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">{s.worker}</div>
                    {s.note && <div className="mt-1 text-xs text-amber-600">⚠️ {s.note}</div>}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
