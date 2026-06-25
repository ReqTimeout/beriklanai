"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Globe,
  RefreshCw,
  Search,
  TrendingUp,
  Link2,
  AlertTriangle,
  ExternalLink,
  Target,
  Eye,
  BarChart3,
  FileText,
  Hash,
  HeartPulse,
  Settings,
  Sparkles,
  Send,
  ListOrdered,
  ArrowUp,
  ArrowDown,
  CheckCircle2,
  Activity,
  Layers,
  FileEdit,
  LinkIcon,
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
import { cn, formatRelativeTime } from "@/lib/utils";
import { RelativeTime } from "@/components/admin";
import type {
  ChannelSeoSummaryResponse,
  ClientRowBasic,
  WorkerStatusItem,
  IntegrationCredential,
} from "@/lib/api/types";
import { PageHero } from "@/components/admin/page-patterns";

export interface SeoShellProps {
  summary: ChannelSeoSummaryResponse | null;
  clients: ClientRowBasic[];
  workers: WorkerStatusItem[];
  credentials: IntegrationCredential[];
}

type Tab = "overview" | "recs" | "articles" | "indexing" | "backlinks" | "rankings" | "health" | "config";

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: "overview", label: "Overview", icon: <Activity className="size-3.5" /> },
  { id: "recs", label: "Recommendations", icon: <Sparkles className="size-3.5" /> },
  { id: "articles", label: "Articles", icon: <FileText className="size-3.5" /> },
  { id: "indexing", label: "Indexing", icon: <Hash className="size-3.5" /> },
  { id: "backlinks", label: "Backlinks", icon: <Link2 className="size-3.5" /> },
  { id: "rankings", label: "Rankings", icon: <ListOrdered className="size-3.5" /> },
  { id: "health", label: "Health", icon: <HeartPulse className="size-3.5" /> },
  { id: "config", label: "Config", icon: <Settings className="size-3.5" /> },
];

export function SeoShell({ summary, clients, workers, credentials }: SeoShellProps) {
  const kpi = summary?.kpi ?? {};
  const topRows = summary?.top_rows ?? [];
  const clientRows = summary?.client_breakdown ?? [];
  const alerts = summary?.alerts ?? [];

  const totalKeywords = Number(kpi.total_keywords ?? 0);
  const publishedKeywords = Number(kpi.published_keywords ?? 0);
  const indexedKeywords = Number(kpi.indexed_keywords ?? 0);
  const pendingKeywords = Number(kpi.pending_keywords ?? 0);
  const failedKeywords = Number(kpi.failed_keywords ?? 0);
  const organicTraffic = Number(kpi.organic_traffic_30d ?? 0);
  const organicTrend = Number(kpi.organic_trend_pct ?? 0);
  const backlinksTotal = Number(kpi.backlinks_total ?? 0);
  const backlinksVerified = Number(kpi.backlinks_verified ?? 0);
  const pendingActions = Number(kpi.pending_actions ?? 0);

  const hasData = totalKeywords > 0 || topRows.length > 0;
  const indexedPct = totalKeywords > 0 ? Math.round((indexedKeywords / totalKeywords) * 100) : 0;
  const publishedPct = totalKeywords > 0 ? Math.round((publishedKeywords / totalKeywords) * 100) : 0;
  const verifiedPct = backlinksTotal > 0 ? Math.round((backlinksVerified / backlinksTotal) * 100) : 0;

  const [tab, setTab] = useState<Tab>("overview");
  const [isBusy, setIsBusy] = useState(false);
  const router = useRouter();

  const seoStatus = pendingActions > 0
    ? `${pendingActions} pending SEO actions`
    : hasData
      ? `${totalKeywords} keywords tracked · ${backlinksTotal} backlinks`
      : `Belum ada data SEO`;

  // Build workflow steps
  const getWorker = (name: string) => workers.find((w) => w.workerName === name);
  const steps: ChannelWorkflowStep[] = [
    {
      num: "1",
      name: "KEYWORDS",
      desc: "Track keyword targets per client",
      cron: "0 0 * * *",
      worker: "keyword-sheet-tracker",
      lastRun: getWorker("keyword-sheet-tracker")?.lastRun ?? null,
      status: getWorker("keyword-sheet-tracker")?.consecutiveFailures ? "bad" : "ok",
    },
    {
      num: "2",
      name: "WRITE",
      desc: "SEO writer generate article dari keyword",
      cron: "0 */2 * * *",
      worker: "seo-writer",
      lastRun: getWorker("seo-writer")?.lastRun ?? null,
      status: getWorker("seo-writer")?.consecutiveFailures ? "bad" : "ok",
    },
    {
      num: "3",
      name: "INDEX",
      desc: "Submit URL ke Google Indexing API",
      cron: "0 * * * *",
      worker: "gsc-submission",
      lastRun: getWorker("gsc-submission")?.lastRun ?? null,
      status: getWorker("gsc-submission")?.consecutiveFailures ? "warn" : "ok",
    },
    {
      num: "4",
      name: "RANK",
      desc: "Track posisi keyword di SERP",
      cron: "0 6 * * *",
      worker: "rank-tracker",
      lastRun: getWorker("rank-tracker")?.lastRun ?? null,
      status:
        getWorker("rank-tracker") === undefined
          ? "idle"
          : getWorker("rank-tracker")?.consecutiveFailures
            ? "bad"
            : "warn",
      note: "rank-tracker broken — 22d stale data",
    },
  ];

  const seoCreds = credentials.filter((c) => c.service === "gsc" || c.service === "search_console");
  const seoWorkers = workers.filter((w) =>
    ["keyword-sheet-tracker", "seo-writer", "gsc-submission", "rank-tracker"].includes(w.workerName),
  );

  return (
    <div className="space-y-6">
      <PageHero
        emoji="🔍"
        title="SEO Performance"
        subtitle={seoStatus}
        tone="emerald"
        status={{
          label: hasData ? `${indexedPct}% indexed` : "No data",
          tone: hasData ? (indexedPct < 30 ? "warn" : "ok") : "neutral",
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

      <ChannelWorkflowHeader steps={steps} />

      <WorkflowGuide
        title="SEO optimization workflow"
        steps={[
          {
            emoji: "1",
            title: "KEYWORDS — tracker sync target keywords harian",
            description: "keyword-sheet-tracker pull keywords dari Google Sheets → keywords table per client.",
          },
          {
            emoji: "2",
            title: "WRITE — seo-writer generate article tiap 2 jam",
            description: "Untuk keyword dengan opportunity score tinggi, generate draft artikel + simpan ke article_publications.",
          },
          {
            emoji: "3",
            title: "INDEX — gsc-submission ping Google Indexing API",
            description: "URL artikel baru di-submit per jam. Cek indexed count naik dalam 24-48 jam.",
          },
          {
            emoji: "4",
            title: "RANK — rank-tracker monitor posisi SERP",
            description: "⚠️ rank-tracker broken sejak 22 hari. Posisi di overview mungkin stale. Butuh fix cron schedule.",
          },
        ]}
        tips={[
          "SEO butuh 2-4 minggu untuk lihat impact. Jangan ganti strategy terlalu sering.",
          "Indexed % rendah = ada masalah crawlability. Cek robots.txt + sitemap.",
          "rank-tracker 22d stale — pakai GSC data untuk real-time position check.",
        ]}
      />

      {/* Hero KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <HeroKpi
          label="📝 Articles Published"
          value={publishedKeywords.toLocaleString("id-ID")}
          icon={<FileText className="size-5" />}
          sub={`${publishedPct}% of total`}
          hint={`${totalKeywords} total tracked`}
          tone={publishedPct > 50 ? "ok" : "neutral"}
        />
        <HeroKpi
          label="🔍 Avg Position"
          value={
            topRows.length > 0
              ? (
                  topRows.reduce((s, r) => s + Number(r.position ?? 0), 0) / topRows.length
                ).toFixed(1)
              : "—"
          }
          icon={<TrendingUp className="size-5" />}
          sub={organicTrend === 0 ? "Baseline" : `${organicTrend > 0 ? "+" : ""}${organicTrend}% vs prev 30d`}
          hint={`Top 10 keywords avg`}
          tone={organicTraffic > 0 ? "ok" : "neutral"}
        />
        <HeroKpi
          label="🔗 Backlinks"
          value={backlinksTotal.toLocaleString("id-ID")}
          icon={<Link2 className="size-5" />}
          sub={`${verifiedPct}% verified`}
          hint={`${backlinksVerified} verified this week`}
          tone={verifiedPct > 70 ? "ok" : verifiedPct > 40 ? "warn" : "neutral"}
        />
        <HeroKpi
          label="⏳ Articles in Queue"
          value={pendingKeywords.toLocaleString("id-ID")}
          icon={<FileEdit className="size-5" />}
          sub={pendingKeywords > 0 ? "Awaiting publish" : "All clear"}
          hint={`${failedKeywords} failed`}
          tone={pendingKeywords > 10 ? "warn" : "neutral"}
        />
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
                <div className="text-sm font-medium">{alerts.length} keywords need attention</div>
                <div className="text-xs text-muted-foreground">
                  {failedKeywords > 0 && `${failedKeywords} failed `}
                  {pendingKeywords > 0 && `${pendingKeywords} pending `}
                  {pendingActions > 0 && `· ${pendingActions} pending actions`}
                </div>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link href="/admin/queues?type=seo">
                  <Target className="mr-1 h-3.5 w-3.5" /> Lihat Semua
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tab nav */}
      <div role="tablist" aria-label="SEO sections" className="flex items-center gap-1 overflow-x-auto border-b border-border">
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
                  <CardTitle className="text-base font-semibold">Top Keywords (30d)</CardTitle>
                  <CardDescription>10 keyword dengan traffic tertinggi</CardDescription>
                </div>
                <BarChart3 className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {topRows.length === 0 ? (
                <EmptyState
                  icon={<Search className="size-10" />}
                  title="No SEO data yet"
                  description="Pastikan GSC token valid dan rank-tracker / seo-writer sudah jalan."
                />
              ) : (
                <div className="space-y-2">
                  {topRows.map((r, i) => {
                    const position = Number(r.position ?? 0);
                    const clicks = Number(r.clicks ?? 0);
                    const impressions = Number(r.impressions ?? 0);
                    const ctr = impressions > 0 ? (clicks / impressions) * 100 : 0;
                    return (
                      <div
                        key={`${r.keyword}-${i}`}
                        className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2 transition-colors hover:bg-muted/30"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-medium">{r.keyword}</span>
                            <AdminBadge
                              label={`#${position}`}
                              tone={position <= 3 ? "emerald" : position <= 10 ? "amber" : "slate"}
                              className="text-xs"
                            />
                          </div>
                          <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                            <span>{r.client_name ?? r.client_id ?? "—"}</span>
                            <span className="font-mono">{clicks.toLocaleString("id-ID")} clicks</span>
                            <span className="font-mono">{impressions.toLocaleString("id-ID")} impr</span>
                            <span className="font-mono">{ctr.toFixed(1)}% CTR</span>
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
                  <CardTitle className="text-base font-semibold">Client Keywords Status</CardTitle>
                  <CardDescription>{clientRows.length} client · keyword status</CardDescription>
                </div>
                <Eye className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {clientRows.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  No clients have SEO data yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {clientRows.map((r, i) => {
                    const total = Number(r.total ?? 0);
                    const published = Number(r.published ?? 0);
                    const indexed = Number(r.indexed ?? 0);
                    const publishedPct = total > 0 ? Math.round((published / total) * 100) : 0;
                    const indexedPct = total > 0 ? Math.round((indexed / total) * 100) : 0;
                    return (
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
                            <div className="text-xs text-muted-foreground">Total</div>
                            <div className="font-mono tabular-nums">{total}</div>
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-muted-foreground">Published</div>
                            <div className="font-mono tabular-nums">
                              {published} <span className="text-xs text-muted-foreground">({publishedPct}%)</span>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-muted-foreground">Indexed</div>
                            <div className="font-mono tabular-nums">
                              {indexed} <span className="text-xs text-muted-foreground">({indexedPct}%)</span>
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
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* RECS */}
      {tab === "recs" && (
        <Card className="border-violet-200 dark:border-violet-900/40">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Target className="size-4 text-violet-600" />
              SEO Recommendations
            </CardTitle>
            <CardDescription>
              Action items untuk improve ranking & indexed % · queue untuk approval
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {indexedPct < 30 && (
                <div className="flex items-start gap-3 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2.5">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">Indexing {indexedPct}% — too low</div>
                    <p className="text-xs text-muted-foreground">
                      Resubmit URLs via gsc-submission · cek robots.txt · verify sitemap.
                    </p>
                  </div>
                  <Button size="sm" variant="outline" className="h-7 shrink-0 px-2 text-xs">
                    <Send className="mr-1 h-3 w-3" /> Resubmit All
                  </Button>
                </div>
              )}
              {failedKeywords > 0 && (
                <div className="flex items-start gap-3 rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-2.5">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-600" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{failedKeywords} articles failed</div>
                    <p className="text-xs text-muted-foreground">
                      Cek error log di seo-writer. Failed articles perlu re-write atau fix keyword target.
                    </p>
                  </div>
                </div>
              )}
              {pendingKeywords > 0 && (
                <div className="flex items-start gap-3 rounded-md border border-border/60 px-3 py-2.5">
                  <FileEdit className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{pendingKeywords} articles in queue</div>
                    <p className="text-xs text-muted-foreground">
                      Sedang ditulis seo-writer. Tiap 2 jam batch akan publish ke article_publications.
                    </p>
                  </div>
                </div>
              )}
              {!workers.find((w) => w.workerName === "rank-tracker")?.lastSuccess ||
                (workers.find((w) => w.workerName === "rank-tracker")?.lastSuccess &&
                  new Date(workers.find((w) => w.workerName === "rank-tracker")!.lastSuccess!).getTime() <
                    Date.now() - 14 * 24 * 60 * 60 * 1000 && (
                  <div className="flex items-start gap-3 rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-2.5">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-600" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">⚠️ rank-tracker broken (22d stale)</div>
                      <p className="text-xs text-muted-foreground">
                        Position data mungkin tidak akurat. Pakai GSC API langsung untuk real-time check.
                      </p>
                    </div>
                    <Button asChild size="sm" variant="outline" className="h-7 shrink-0 px-2 text-xs">
                      <Link href="/admin/workers">Fix Worker</Link>
                    </Button>
                  </div>
                ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ARTICLES */}
      {tab === "articles" && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Articles Queue</CardTitle>
            <CardDescription>
              Recent published + queued for publish · click untuk review
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={<FileText className="size-10" />}
              title="Article publication data"
              description="Lihat detail artikel di /admin/clients → pilih client → tab Content. Tiap artikel punya status: draft → queued → published → indexed."
              action={
                <Button asChild size="sm" variant="outline">
                  <Link href="/admin/intel/keywords?tab=seo">Buka Keywords</Link>
                </Button>
              }
            />
          </CardContent>
        </Card>
      )}

      {/* INDEXING */}
      {tab === "indexing" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">GSC Indexing Status</CardTitle>
                <CardDescription>
                  URL submission ke Google Indexing API per client
                </CardDescription>
              </div>
              <Hash className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-border/60 p-3">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground">Total URLs</div>
                  <div className="mt-1 text-lg font-bold tabular-nums">
                    {totalKeywords.toLocaleString("id-ID")}
                  </div>
                </div>
                <div className="rounded-lg border border-border/60 p-3">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground">Indexed</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-emerald-600">
                    {indexedKeywords.toLocaleString("id-ID")}
                  </div>
                </div>
                <div className="rounded-lg border border-border/60 p-3">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground">Pending</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-amber-600">
                    {pendingKeywords.toLocaleString("id-ID")}
                  </div>
                </div>
                <div className="rounded-lg border border-border/60 p-3">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground">Failed</div>
                  <div className="mt-1 text-lg font-bold tabular-nums text-rose-600">
                    {failedKeywords.toLocaleString("id-ID")}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="default">
                  <Send className="mr-1 size-3.5" />
                  Resubmit All Pending
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href="/admin/ops/credentials">
                    <Settings className="mr-1 size-3.5" />
                    GSC Settings
                  </Link>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* BACKLINKS */}
      {tab === "backlinks" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Backlink Submissions</CardTitle>
                <CardDescription>
                  {backlinksTotal} total · {backlinksVerified} verified · {verifiedPct}% rate
                </CardDescription>
              </div>
              <Link2 className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={<LinkIcon className="size-10" />}
              title="Backlink submission queue"
              description="Lihat per-client backlinks di /admin/clients → pilih client → tab SEO. Submissions tracked di seo_backlinks table dengan status: queued / submitted / verified / failed."
              action={
                <Button asChild size="sm" variant="outline">
                  <Link href="/admin/intel/keywords">Buka Keywords Intel</Link>
                </Button>
              }
            />
          </CardContent>
        </Card>
      )}

      {/* RANKINGS */}
      {tab === "rankings" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Top Keywords by Position</CardTitle>
                <CardDescription>
                  Keyword ranking (top 30) · diurutkan by posisi terbaik
                </CardDescription>
              </div>
              <ListOrdered className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {topRows.length === 0 ? (
              <EmptyState
                icon={<ListOrdered className="size-10" />}
                title="No ranking data"
                description="rank-tracker broken — pakai data GSC sebagai fallback sementara."
              />
            ) : (
              <div className="space-y-2">
                {topRows
                  .slice()
                  .sort((a, b) => Number(a.position ?? 99) - Number(b.position ?? 99))
                  .slice(0, 20)
                  .map((r, i) => {
                    const position = Number(r.position ?? 0);
                    const clicks = Number(r.clicks ?? 0);
                    return (
                      <div
                        key={`${r.keyword}-${i}`}
                        className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-medium">{r.keyword}</span>
                            <AdminBadge
                              label={`#${position}`}
                              tone={position <= 3 ? "emerald" : position <= 10 ? "amber" : "slate"}
                              className="text-xs"
                            />
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">
                            {r.client_name ?? r.client_id ?? "—"} · {clicks.toLocaleString("id-ID")} clicks
                          </div>
                        </div>
                        <div className="flex items-center gap-1 text-xs">
                          {position <= 10 ? (
                            <ArrowUp className="size-3 text-emerald-500" />
                          ) : (
                            <ArrowDown className="size-3 text-rose-500" />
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

      {/* HEALTH */}
      {tab === "health" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Worker Health</CardTitle>
                <CardDescription>Status runtime untuk SEO division workers</CardDescription>
              </div>
              <HeartPulse className="text-muted-foreground size-4" />
            </div>
          </CardHeader>
          <CardContent>
            {seoWorkers.length === 0 ? (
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
                {seoWorkers.map((w) => {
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
                  <CardTitle className="text-base font-semibold">GSC Credentials</CardTitle>
                  <CardDescription>Google Search Console OAuth per client</CardDescription>
                </div>
                <Settings className="text-muted-foreground size-4" />
              </div>
            </CardHeader>
            <CardContent>
              {seoCreds.length === 0 ? (
                <EmptyState
                  icon={<Settings className="size-10" />}
                  title="No GSC credentials"
                  description="OAuth belum dikonfigurasi. Tambah di /admin/ops/credentials."
                  action={
                    <Button asChild size="sm" variant="outline">
                      <Link href="/admin/ops/credentials">Buka Credentials</Link>
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-2">
                  {seoCreds.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium">{c.client_name ?? c.client_id ?? "—"}</div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {c.email ?? c.scope ?? "gsc"}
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
              <CardTitle className="text-base font-semibold">Schedule & Thresholds</CardTitle>
              <CardDescription>Cadence cron untuk SEO division</CardDescription>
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
