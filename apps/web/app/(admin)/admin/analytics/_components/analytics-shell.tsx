"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  BarChart3,
  Users,
  MousePointerClick,
  TrendingUp,
  Globe,
  Activity,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Clock,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  HeartPulse,
  Settings,
  Sparkles,
  Filter,
  Layers,
  Target,
  ArrowRight,
  MapPin,
} from "lucide-react";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import {
  ChannelWorkflowHeader,
  type ChannelWorkflowStep,
} from "@/components/admin/channel-workflow-header";
import { HeroKpi } from "@/components/admin/hero-kpi";
import { AdminBadge } from "@/components/admin/admin-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/admin/empty-state";
import { cn, formatRelativeTime } from "@/lib/utils";
import { RelativeTime } from "@/components/admin";
import type {
  AnalyticsOverview,
  ClientRowBasic,
  WorkerStatusItem,
  IntegrationCredential,
} from "@/lib/api/types";
import { PageHero } from "@/components/admin/page-patterns";

export interface AnalyticsShellProps {
  overview: AnalyticsOverview | null;
  clients: Array<Record<string, unknown>>;
  workers: WorkerStatusItem[];
  credentials: IntegrationCredential[];
}

type Tab =
  | "overview"
  | "sessions"
  | "funnel"
  | "goals"
  | "geo"
  | "clients"
  | "health"
  | "config";

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "overview", label: "Overview", icon: <Activity className="size-3.5" /> },
  { id: "sessions", label: "Sessions", icon: <TrendingUp className="size-3.5" /> },
  { id: "funnel", label: "Funnel", icon: <Filter className="size-3.5" /> },
  { id: "goals", label: "Goals", icon: <Target className="size-3.5" /> },
  { id: "geo", label: "Geo", icon: <MapPin className="size-3.5" /> },
  { id: "clients", label: "Per-Client", icon: <Users className="size-3.5" /> },
  { id: "health", label: "Health", icon: <HeartPulse className="size-3.5" /> },
  { id: "config", label: "Config", icon: <Settings className="size-3.5" /> },
];

export function AnalyticsShell({ overview, clients, workers, credentials }: AnalyticsShellProps) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("overview");
  const [isBusy, setIsBusy] = useState(false);
  const [expandedClient, setExpandedClient] = useState<string | null>(null);

  type ClientRowData = {
    id: string;
    nama: string;
    domain: string;
    sessions: number;
    conversions: number;
    bounce: number;
    rate: number;
    ga4_property_id: string | null | undefined;
    analytics_fresh: boolean | undefined;
  };

  const sessions = overview?.sessions30d ?? 0;
  const conversions = overview?.conversions30d ?? 0;
  const convRate = overview?.conversionRate ?? 0;
  const bounce = overview?.bounceRate ?? 0;
  const avgSession = overview?.avgSessionDuration ?? 0;
  const topSources = overview?.topSources ?? [];
  const funnel = overview?.funnelSteps ?? [];

  const ga4Creds = credentials.filter((c) => c.service === "ga4");
  const ga4Healthy = ga4Creds.some((c) => c.is_valid === 1);
  const ga4Invalid = ga4Creds.length > 0 && ga4Creds.every((c) => c.is_valid !== 1);

  const ga4Workers = workers.filter((w) =>
    ["hourly-metrics-collector", "analytics-funnel", "analytics-daily"].includes(w.workerName),
  );

  const getWorker = (name: string) => workers.find((w) => w.workerName === name);

  const steps: ChannelWorkflowStep[] = [
    {
      num: "1",
      name: "COLLECT",
      desc: "Pull GA4 metrics hourly",
      cron: "0 * * * *",
      worker: "hourly-metrics-collector",
      lastRun: getWorker("hourly-metrics-collector")?.lastRun ?? null,
      status: getWorker("hourly-metrics-collector")?.consecutiveFailures ? "warn" : "ok",
      note: getWorker("hourly-metrics-collector")?.consecutiveFailures
        ? "⚠️ Sometimes lies about GA4"
        : undefined,
    },
    {
      num: "2",
      name: "FUNNEL",
      desc: "Build conversion funnel per client",
      cron: "0 */6 * * *",
      worker: "analytics-funnel",
      lastRun: getWorker("analytics-funnel")?.lastRun ?? null,
      status: getWorker("analytics-funnel")?.consecutiveFailures ? "bad" : "ok",
    },
    {
      num: "3",
      name: "REPORT",
      desc: "Generate daily analytics report",
      cron: "30 6 * * *",
      worker: "analytics-daily",
      lastRun: getWorker("analytics-daily")?.lastRun ?? null,
      status: getWorker("analytics-daily")?.consecutiveFailures ? "bad" : "ok",
    },
    {
      num: "4",
      name: "ALERT",
      desc: "Anomaly detection + notif",
      cron: "*/30 * * * *",
      worker: "cns-watcher",
      lastRun: getWorker("cns-watcher")?.lastRun ?? null,
      status: getWorker("cns-watcher")?.consecutiveFailures ? "bad" : "ok",
    },
  ];

  const clientRows = (clients as Array<Record<string, unknown>>)
    .filter((c) => {
      const k = c.kpi as { sessions30d?: number } | undefined;
      return (k?.sessions30d ?? 0) > 0;
    })
    .map((c) => {
      const k = c.kpi as
        | {
            sessions30d?: number;
            funnelConversions30d?: number;
            bounceRate30d?: number;
          }
        | undefined;
      const s = k?.sessions30d ?? 0;
      const conv = k?.funnelConversions30d ?? 0;
      const b = k?.bounceRate30d ?? 0;
      return {
        id: (c.clientId ?? c.client_id) as string,
        nama: c.nama as string,
        domain: (c.domain as string) ?? "",
        sessions: s,
        conversions: conv,
        bounce: b,
        rate: s > 0 ? (conv / s) * 100 : 0,
        ga4_property_id: c.ga4_property_id as string | null | undefined,
        analytics_fresh: c.analytics_fresh as boolean | undefined,
      };
    });

  const analyticsStatus = ga4Invalid
    ? `⚠️ GA4 token invalid · ${ga4Creds.length} creds all failed`
    : !ga4Healthy && ga4Creds.length > 0
      ? `🟡 ${ga4Creds.filter((c) => c.is_valid !== 1).length}/${ga4Creds.length} GA4 creds invalid`
      : ga4Healthy
        ? `🟢 GA4 connected · ${sessions.toLocaleString("id-ID")} sessions 30d`
        : `Belum ada data Analytics`;

  function handlePullLatest() {
    setIsBusy(true);
    try {
      fetch("/api/admin/analytics/pull-latest", { method: "POST" });
    } catch {
      // optional endpoint
    }
    router.refresh();
    setTimeout(() => setIsBusy(false), 1200);
  }

  return (
    <div className="space-y-6">
      <PageHero
        emoji="📊"
        title="Analytics & Funnel"
        subtitle={analyticsStatus}
        tone="violet"
        status={{
          label: ga4Invalid ? "Auth Invalid" : ga4Healthy ? "Connected" : "No data",
          tone: ga4Invalid ? "bad" : ga4Healthy ? "ok" : "neutral",
        }}
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => router.refresh()}
            >
              <RefreshCw className="mr-1.5 size-3.5" />
              Refresh
            </Button>
            <Button
              size="sm"
              variant="default"
              onClick={handlePullLatest}
              disabled={isBusy}
            >
              <RefreshCw className={`mr-1.5 size-3.5 ${isBusy ? "animate-spin" : ""}`} />
              {isBusy ? "Pulling..." : "Pull Latest"}
            </Button>
          </>
        }
      />

      {/* GA4 Auth Status Banner */}
      {ga4Invalid && (
        <Card className="border-rose-500/40 bg-rose-500/5">
          <CardContent className="py-3">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-rose-500/15">
                <AlertTriangle className="size-4 text-rose-600" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-rose-700 dark:text-rose-400">
                  ⚠️ GA4 API Token INVALID
                </div>
                <div className="text-xs text-muted-foreground">
                  {ga4Creds.length} credentials all invalid. Analytics data tidak bisa di-pull.
                </div>
              </div>
              <Button asChild size="sm" variant="default" className="shrink-0">
                <Link href="/admin/ops/credentials">
                  <Settings className="mr-1 size-3.5" />
                  Re-auth
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <ChannelWorkflowHeader steps={steps} />

      <WorkflowGuide
        title="Analytics pipeline"
        steps={[
          {
            emoji: "1",
            title: "COLLECT — hourly-metrics-collector pull GA4 data",
            description: "Setiap jam, worker menarik sessions, bounce, conv dari GA4 Data API per client.",
          },
          {
            emoji: "2",
            title: "FUNNEL — analytics-funnel build conversion funnel",
            description: "Tiap 6 jam, funnel steps di-rebuild dari GA4 events + landing page URLs.",
          },
          {
            emoji: "3",
            title: "REPORT — analytics-daily morning report",
            description: "06:30 WIB generate PDF daily report · auto-sent ke Telegram per client.",
          },
          {
            emoji: "4",
            title: "ALERT — anomaly detection via cns-watcher",
            description: "Drop > 30% session atau spike bounce > 50% trigger alert ke Owner Telegram.",
          },
        ]}
        tips={[
          "Conversion rate < 2% = biasanya landing page atau offer yang kurang menarik. Cek LP Audit.",
          "Bounce rate tinggi di mobile = UX issue. Cek dengan mobile user testing.",
          "Cross-reference dengan channel lain untuk full picture attribution.",
        ]}
      />

      {/* Hero KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <HeroKpi
          label="👥 Sessions 30d"
          value={sessions.toLocaleString("id-ID")}
          icon={<Activity className="size-5" />}
          sub="Lintas client"
          hint="GA4 sessions"
          tone="neutral"
        />
        <HeroKpi
          label="🎯 Conversion Rate"
          value={convRate > 0 ? `${(convRate * 100).toFixed(2)}%` : "—"}
          icon={<Target className="size-5" />}
          sub={`${conversions.toLocaleString("id-ID")} conversions`}
          hint={convRate > 0.02 ? "Above 2% baseline" : "Below 2% baseline"}
          tone={convRate > 0.05 ? "ok" : convRate > 0.02 ? "neutral" : "warn"}
        />
        <HeroKpi
          label="📉 Bounce Rate"
          value={bounce > 0 ? `${(bounce * 100).toFixed(0)}%` : "—"}
          icon={<Users className="size-5" />}
          sub={
            bounce > 0.7
              ? "Tinggi — perlu optimasi LP"
              : bounce > 0.5
                ? "Sedang"
                : "Bagus"
          }
          hint="Engagement quality"
          tone={bounce > 0.7 ? "bad" : bounce > 0.5 ? "warn" : "ok"}
        />
        <HeroKpi
          label="⏳ Active Goals"
          value={funnel.length.toString()}
          icon={<MousePointerClick className="size-5" />}
          sub={`${funnel.length} funnel steps`}
          hint="GA4 conversion events"
          tone={funnel.length > 0 ? "ok" : "neutral"}
        />
      </div>

      {/* Tab nav */}
      <div role="tablist" aria-label="Analytics sections" className="flex items-center gap-1 overflow-x-auto border-b border-border">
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
                  <CardTitle className="flex items-center gap-2 text-base font-semibold">
                    📊 Conversion Funnel
                  </CardTitle>
                  <CardDescription>Track user journey from visit to conversion</CardDescription>
                </div>
                <TrendingUp className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {funnel.length === 0 ? (
                <EmptyState
                  icon={<TrendingUp className="size-10" />}
                  title="No funnel yet"
                  description="Funnel config belum disetup. Buka client detail → tab Analytics."
                />
              ) : (
                <>
                  <div className="space-y-3">
                    {funnel.map((step, idx, arr) => {
                      const maxValue = arr[0].count || 1;
                      const widthPercent = Math.max((step.count / maxValue) * 100, 10);
                      const conversionRate = idx > 0 ? ((step.count / arr[idx - 1].count) * 100).toFixed(1) : "100";
                      const colors = ["bg-blue-500", "bg-indigo-500", "bg-violet-500", "bg-emerald-500"];
                      const icons = ["👁️", "⏱️", "⚡", "🎯"];

                      return (
                        <div key={step.step} className="space-y-1">
                          <div className="flex items-center justify-between text-sm">
                            <div className="flex items-center gap-2">
                              <span className="text-lg">{icons[idx % icons.length]}</span>
                              <span className="font-medium">{step.step}</span>
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="font-mono tabular-nums">{step.count.toLocaleString("id-ID")}</span>
                              {idx > 0 && (
                                <AdminBadge
                                  tone={
                                    parseFloat(conversionRate) > 50
                                      ? "emerald"
                                      : parseFloat(conversionRate) > 20
                                        ? "amber"
                                        : "red"
                                  }
                                  label={`${conversionRate}%`}
                                />
                              )}
                            </div>
                          </div>
                          <div className="h-3 overflow-hidden rounded-full bg-muted">
                            <div
                              className={`h-full ${colors[idx % colors.length]} transition-all duration-500 ease-out`}
                              style={{ width: `${widthPercent}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-6 space-y-2 border-t pt-6">
                    <div className="text-sm font-medium">💡 Funnel Insights</div>
                    <div className="space-y-1 text-sm text-muted-foreground">
                      <div>
                        • Overall conversion rate:{" "}
                        <span className="font-mono text-foreground">
                          {funnel.length >= 2 &&
                          funnel[funnel.length - 1].count &&
                          funnel[0].count
                            ? ((funnel[funnel.length - 1].count / funnel[0].count) * 100).toFixed(2)
                            : "0"}
                          %
                        </span>
                      </div>
                      <div>
                        • Biggest drop-off:{" "}
                        <span className="font-mono text-foreground">
                          {funnel.length >= 2 ? `${funnel[0].step} → ${funnel[1].step}` : "N/A"}
                        </span>
                      </div>
                      <div>• Optimization tip: Improve landing page engagement to reduce drop-off</div>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base font-semibold">
                    🌐 Traffic Sources
                  </CardTitle>
                  <CardDescription>Where your visitors come from</CardDescription>
                </div>
                <Globe className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {topSources.length === 0 ? (
                <EmptyState
                  icon={<Globe className="size-10" />}
                  title="No traffic data yet"
                  description="Backend analytics pull butuh GA4 aktif. Cek /admin/ops/credentials."
                />
              ) : (
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  {topSources.slice(0, 8).map((s, i) => {
                    const total =
                      topSources.reduce((sum, src) => sum + (src.sessions || 0), 0) || 1;
                    const percentage = (((s.sessions || 0) / total) * 100).toFixed(1);
                    const icons = ["🔍", "🔗", "📱", "💰", "📧", "🌐", "📊", "🎯"];
                    const colors = [
                      "bg-emerald-500",
                      "bg-blue-500",
                      "bg-violet-500",
                      "bg-amber-500",
                      "bg-rose-500",
                      "bg-indigo-500",
                      "bg-teal-500",
                      "bg-orange-500",
                    ];

                    return (
                      <div
                        key={i}
                        className="relative overflow-hidden rounded-lg border p-4 transition-colors hover:border-primary/50"
                      >
                        <div className="mb-2 flex items-start justify-between">
                          <span className="text-2xl">{icons[i % icons.length]}</span>
                          <span className="text-xs text-muted-foreground">{percentage}%</span>
                        </div>
                        <div className="font-mono text-lg font-bold tabular-nums">
                          {(s.sessions || 0).toLocaleString("id-ID")}
                        </div>
                        <div className="text-xs text-muted-foreground">{s.source}</div>
                        <div className="absolute bottom-0 left-0 h-1 w-full bg-muted">
                          <div
                            className={`h-full ${colors[i % colors.length]}`}
                            style={{ width: `${percentage}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* SESSIONS */}
      {tab === "sessions" && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Sessions Timeline</CardTitle>
                <CardDescription>30d session volume + engagement metrics</CardDescription>
              </div>
              <Clock className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-border/60 p-3">
                <div className="text-xs uppercase tracking-wider text-muted-foreground">Sessions</div>
                <div className="mt-1 text-lg font-bold tabular-nums">
                  {sessions.toLocaleString("id-ID")}
                </div>
              </div>
              <div className="rounded-lg border border-border/60 p-3">
                <div className="text-xs uppercase tracking-wider text-muted-foreground">Users</div>
                <div className="mt-1 text-lg font-bold tabular-nums">
                  {(overview?.users30d ?? 0).toLocaleString("id-ID")}
                </div>
              </div>
              <div className="rounded-lg border border-border/60 p-3">
                <div className="text-xs uppercase tracking-wider text-muted-foreground">Avg Duration</div>
                <div className="mt-1 text-lg font-bold tabular-nums">
                  {avgSession > 0 ? `${Math.round(avgSession)}s` : "—"}
                </div>
              </div>
              <div className="rounded-lg border border-border/60 p-3">
                <div className="text-xs uppercase tracking-wider text-muted-foreground">Pages/Session</div>
                <div className="mt-1 text-lg font-bold tabular-nums">—</div>
              </div>
            </div>
            <div className="mt-4 rounded-lg border border-dashed bg-muted/20 p-6 text-center text-sm text-muted-foreground">
              Timeline chart tersedia di full dashboard · data source: hourly-metrics-collector
            </div>
          </CardContent>
        </Card>
      )}

      {/* FUNNEL */}
      {tab === "funnel" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-semibold">Funnel Visualization</CardTitle>
            <CardDescription>Step-by-step conversion dari visit → conv</CardDescription>
          </CardHeader>
          <CardContent>
            {funnel.length === 0 ? (
              <EmptyState
                icon={<Filter className="size-10" />}
                title="No funnel configured"
                description="Setup funnel di client detail → Analytics tab. Tiap step butuh goal event di GA4."
              />
            ) : (
              <div className="space-y-4">
                {funnel.map((step, idx, arr) => {
                  const prev = idx > 0 ? arr[idx - 1].count : null;
                  const dropoff = prev !== null ? prev - step.count : 0;
                  const dropoffPct = prev !== null && prev > 0 ? (dropoff / prev) * 100 : 0;
                  return (
                    <div key={step.step} className="space-y-2 rounded-lg border border-border/60 p-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-lg">{["👁️", "⏱️", "⚡", "🎯"][idx % 4]}</span>
                          <span className="font-medium">{step.step}</span>
                        </div>
                        <div className="font-mono text-lg font-bold tabular-nums">
                          {step.count.toLocaleString("id-ID")}
                        </div>
                      </div>
                      {prev !== null && (
                        <div className="flex items-center gap-2 text-xs">
                          <ArrowRight className="size-3 text-muted-foreground" />
                          <span className="text-muted-foreground">Drop-off:</span>
                          <AdminBadge
                            label={`${dropoff.toLocaleString("id-ID")} (${dropoffPct.toFixed(1)}%)`}
                            tone={dropoffPct > 50 ? "red" : dropoffPct > 20 ? "amber" : "emerald"}
                            className="text-xs"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* GOALS */}
      {tab === "goals" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-semibold">Goal Tracking</CardTitle>
            <CardDescription>GA4 conversion events + custom goals</CardDescription>
          </CardHeader>
          <CardContent>
            {funnel.length === 0 ? (
              <EmptyState
                icon={<Target className="size-10" />}
                title="No goals configured"
                description="Setup conversion goals di GA4 dashboard · otomatis muncul di sini setelah hourly-metrics-collector pull."
              />
            ) : (
              <div className="space-y-2">
                {funnel.map((step, idx) => (
                  <div
                    key={step.step}
                    className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2.5"
                  >
                    <div className="flex items-center gap-2">
                      <Layers className="size-4 text-muted-foreground" />
                      <span className="text-sm font-medium">{step.step}</span>
                    </div>
                    <div className="text-right">
                      <div className="font-mono text-sm font-bold tabular-nums">
                        {step.count.toLocaleString("id-ID")}
                      </div>
                      <div className="text-xs text-muted-foreground">events</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* GEO */}
      {tab === "geo" && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Geo Performance</CardTitle>
                <CardDescription>Session + conversion by country/city</CardDescription>
              </div>
              <MapPin className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={<MapPin className="size-10" />}
              title="Geo breakdown"
              description="Lihat distribusi geo per client di Google Analytics dashboard. Integration dengan GA4 geography report tersedia via API."
              action={
                <Button asChild size="sm" variant="outline">
                  <a
                    href="https://analytics.google.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink className="mr-1 size-3.5" /> Buka GA4
                  </a>
                </Button>
              }
            />
          </CardContent>
        </Card>
      )}

      {/* CLIENTS */}
      {tab === "clients" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Per-Client Analytics</CardTitle>
                <CardDescription>Sessions, conversions, bounce rate — klik untuk detail</CardDescription>
              </div>
              <BarChart3 className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {clientRows.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No analytics data per client yet.
              </p>
            ) : (
              <div className="space-y-2">
                {clientRows.map((r) => {
                  const bTone =
                    r.bounce > 0.7 ? "red" : r.bounce > 0.5 ? "amber" : "emerald";
                  const isExpanded = expandedClient === r.id;
                  const isHighPerformer = r.rate > 5 && r.bounce < 0.5;
                  const isStruggling = r.bounce > 0.7 || r.rate < 1;

                  return (
                    <div key={r.id} className="space-y-0">
                      <div
                        onClick={() => setExpandedClient(isExpanded ? null : r.id)}
                        className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2.5 transition-colors hover:bg-muted/50"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="text-lg">
                            {isHighPerformer ? "📈" : isStruggling ? "⚠️" : "📊"}
                          </span>
                          <div>
                            <div className="text-sm font-medium">{r.nama}</div>
                            <div className="font-mono text-xs text-muted-foreground">
                              {r.domain ?? r.id}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-4 text-sm">
                          <div className="text-right">
                            <div className="text-xs text-muted-foreground">Sessions</div>
                            <div className="font-mono tabular-nums">
                              {r.sessions.toLocaleString("id-ID")}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-muted-foreground">Conv</div>
                            <div className="font-mono tabular-nums">
                              {r.conversions.toLocaleString("id-ID")}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-muted-foreground">Rate</div>
                            <div className="font-mono tabular-nums">{r.rate.toFixed(1)}%</div>
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-muted-foreground">Bounce</div>
                            <AdminBadge
                              tone={bTone}
                              label={`${(r.bounce * 100).toFixed(0)}%`}
                              className="text-xs"
                            />
                          </div>
                          {isExpanded ? (
                            <ChevronUp className="size-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                          )}
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="ml-6 mr-3 mt-1 space-y-2 rounded-md border border-border/40 bg-muted/20 p-3">
                          <div className="mb-2 text-xs font-medium text-muted-foreground">
                            📊 Detailed Metrics
                          </div>
                          <div className="grid grid-cols-3 gap-3 text-sm">
                            <div>
                              <div className="text-xs text-muted-foreground">Bounce Rate</div>
                              <div className="font-mono font-medium tabular-nums">
                                {(r.bounce * 100).toFixed(1)}%
                              </div>
                            </div>
                            <div>
                              <div className="text-xs text-muted-foreground">Conv Rate</div>
                              <div className="font-mono font-medium tabular-nums">
                                {r.rate.toFixed(2)}%
                              </div>
                            </div>
                            <div>
                              <div className="text-xs text-muted-foreground">GA4 Property</div>
                              <div className="font-mono font-medium tabular-nums">
                                {r.ga4_property_id ?? "—"}
                              </div>
                            </div>
                          </div>

                          <div className="space-y-1 border-t border-border/30 pt-2">
                            <div className="text-xs font-medium text-muted-foreground">
                              💡 Performance Insights
                            </div>
                            <div className="space-y-0.5 text-xs text-muted-foreground">
                              {isHighPerformer && (
                                <div>• 🎯 High performer — strong conversion rate and low bounce</div>
                              )}
                              {isStruggling && r.bounce > 0.7 && (
                                <div>• ⚠️ High bounce rate — review landing page quality</div>
                              )}
                              {isStruggling && r.rate < 1 && (
                                <div>• ⚠️ Low conversion rate — optimize funnel and CTAs</div>
                              )}
                              {!isHighPerformer && !isStruggling && (
                                <div>• 📊 Moderate performance — monitor for trends</div>
                              )}
                            </div>
                          </div>

                          <div className="border-t border-border/30 pt-2">
                            <Link
                              href={`/admin/clients/${r.id}`}
                              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                            >
                              View full client details <ExternalLink className="size-3" />
                            </Link>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* HEALTH */}
      {tab === "health" && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Worker Health</CardTitle>
                <CardDescription>Status runtime untuk Analytics division</CardDescription>
              </div>
              <HeartPulse className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {ga4Workers.length === 0 ? (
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
                {ga4Workers.map((w) => {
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
                  <CardTitle className="text-base font-semibold">GA4 Credentials</CardTitle>
                  <CardDescription>Google Analytics 4 OAuth per client</CardDescription>
                </div>
                <Settings className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {ga4Creds.length === 0 ? (
                <EmptyState
                  icon={<Settings className="size-10" />}
                  title="No GA4 credentials"
                  description="OAuth belum dikonfigurasi. Tambah di /admin/ops/credentials untuk mulai sync analytics data."
                  action={
                    <Button asChild size="sm" variant="default">
                      <Link href="/admin/ops/credentials">
                        <Settings className="mr-1 size-3.5" /> Setup GA4
                      </Link>
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-2">
                  {ga4Creds.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium">{c.client_name ?? c.client_id ?? "—"}</div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {c.email ?? c.scope ?? "ga4"}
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
              <CardDescription>Cadence cron untuk Analytics division</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {steps.map((s) => (
                  <div key={s.num} className="rounded-lg border border-border/60 p-3">
                    <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Step {s.num} · {s.name}
                    </div>
                    <div className="mt-1 font-mono text-sm">{s.cron}</div>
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
