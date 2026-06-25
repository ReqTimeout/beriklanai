"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Target,
  Zap,
  Eye,
  Globe,
  Activity,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  Sparkles,
  Play,
  Loader2,
  Radar,
  ArrowUpRight,
  ArrowDownRight,
  ExternalLink,
  Bell,
  Crown,
  CheckCircle2,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import { clientFetch } from "@/lib/api/client";
import { toast } from "sonner";

type CompetitorRow = {
  id?: number | string;
  client_id: string;
  client_name?: string;
  domain: string;
  name?: string;
  added_at?: string;
  last_scanned?: string | null;
  metrics?: {
    domain_authority?: number;
    organic_traffic?: number;
    keywords_ranking?: number;
    backlinks?: number;
    impression_share?: number;
    overlap_rate?: number;
    position_above_rate?: number;
    average_position?: number;
    rank?: number;
  };
  changes?: {
    traffic_change?: number;
    keyword_change?: number;
    backlink_change?: number;
    rank_change?: number;
  };
  source?: string;
};

type AuctionInsight = {
  client_id: string;
  client_name?: string;
  competitor_domain?: string;
  domain?: string;
  competitor_name?: string;
  impression_share?: number;
  overlap_rate?: number;
  average_position?: number;
  position_above_rate?: number;
  top_of_page_rate?: number;
  date?: string;
  captured_at?: string;
};

type Movement = {
  domain?: string;
  competitor_domain?: string;
  client_id?: string;
  client_name?: string;
  movement?: number;
  rank?: number;
  previous_rank?: number;
  rank_change?: number;
  keyword?: string;
  detected_at?: string;
  date?: string;
};

type AlertItem = {
  id?: number | string;
  client_id?: string;
  client_name?: string;
  domain?: string;
  type?: string;
  severity?: string;
  message?: string;
  summary?: string;
  created_at?: string;
};

interface Props {
  competitors: CompetitorRow[];
  auctions: AuctionInsight[];
  movements: Movement[];
  alerts: AlertItem[];
  clients: { client_id: string; nama: string }[];
}

type TabKey = "byClient" | "threats" | "opportunities" | "auction";

const TAB_META: Record<TabKey, { label: string; icon: any; tone: string }> = {
  byClient: { label: "By Client", icon: Globe, tone: "from-blue-500/15 via-transparent" },
  threats: { label: "Threats", icon: AlertTriangle, tone: "from-rose-500/15 via-transparent" },
  opportunities: { label: "Opportunities", icon: Sparkles, tone: "from-emerald-500/15 via-transparent" },
  auction: { label: "Auction Insights", icon: Radar, tone: "from-violet-500/15 via-transparent" },
};

export function CompetitorsShell({ competitors, auctions, movements, alerts, clients }: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("byClient");
  const [search, setSearch] = useState("");
  const [clientFilter, setClientFilter] = useState("all");
  const [isRunning, startRun] = useTransition();

  const stats = useMemo(() => {
    const totalTracked = competitors.length;
    const auctionsCount = auctions.length;
    const movementsThisWeek = movements.filter((m) => {
      const ts = m.detected_at || m.date;
      if (!ts) return true;
      const ageDays = (Date.now() - new Date(ts).getTime()) / (1000 * 60 * 60 * 24);
      return ageDays <= 7;
    }).length;
    const rising = movements.filter((m) => (m.movement ?? m.rank_change ?? 0) > 0).length;
    const falling = movements.filter((m) => (m.movement ?? m.rank_change ?? 0) < 0).length;
    const clientsCovered = new Set(competitors.map((c) => c.client_id)).size;
    const openAlerts = alerts.filter((a) => !a.severity || a.severity !== "resolved").length;
    return { totalTracked, auctionsCount, movementsThisWeek, rising, falling, clientsCovered, openAlerts };
  }, [competitors, auctions, movements, alerts]);

  const filteredCompetitors = useMemo(() => {
    return competitors.filter((c) => {
      const matchSearch =
        !search ||
        c.domain?.toLowerCase().includes(search.toLowerCase()) ||
        c.client_name?.toLowerCase().includes(search.toLowerCase());
      const matchClient = clientFilter === "all" || c.client_id === clientFilter;
      return matchSearch && matchClient;
    });
  }, [competitors, search, clientFilter]);

  const threats = useMemo(
    () =>
      movements
        .filter((m) => (m.movement ?? m.rank_change ?? 0) > 0)
        .sort((a, b) => (b.movement ?? b.rank_change ?? 0) - (a.movement ?? a.rank_change ?? 0))
        .slice(0, 30),
    [movements]
  );

  const opportunities = useMemo(
    () =>
      movements
        .filter((m) => (m.movement ?? m.rank_change ?? 0) < 0)
        .sort((a, b) => (a.movement ?? a.rank_change ?? 0) - (b.movement ?? b.rank_change ?? 0))
        .slice(0, 30),
    [movements]
  );

  function handleRunAnalysis() {
    startRun(async () => {
      try {
        const res = await clientFetch<any>("/api/admin/competitor-intelligence/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        const data = await res.json();
        if (data?.ok || data?.success) {
          toast.success(`Competitor analysis queued · ${data.processed ?? data.clients ?? 0} clients`);
          router.refresh();
        } else {
          toast.error(data?.error || "Run analysis failed");
        }
      } catch (e: any) {
        toast.error(e?.message || "Run analysis failed");
      }
    });
  }

  const status =
    stats.totalTracked > 0
      ? `🟢 ${stats.totalTracked} competitors tracked across ${stats.clientsCovered} clients`
      : "Belum ada kompetitor yang dilacak";

  return (
    <PageWrapper>
      <div className="space-y-5">
        <PageHeader
          title="Competitor Intelligence"
          description={status}
          breadcrumbs={[
            { label: "Dashboard", href: "/admin/dashboard" },
            { label: "Intel", href: "/admin/intel" },
            { label: "Competitors" },
          ]}
          actions={
            <Button
              size="sm"
              onClick={handleRunAnalysis}
              disabled={isRunning}
              className="h-8 gap-1.5 bg-gradient-to-br from-violet-500 to-blue-600 text-white shadow-lg shadow-violet-500/20 hover:shadow-violet-500/40"
            >
              {isRunning ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Play className="size-3.5 fill-current" />
              )}
              {isRunning ? "Running..." : "Run Analysis Now"}
            </Button>
          }
        />

        <WorkflowGuide
          title="Cara kerja Competitor Intelligence"
          steps={[
            {
              emoji: "1",
              title: "Detect (auction-insights cron)",
              description: "Cron 4×/hari menarik impression share, overlap rate, dan position data dari Google Ads.",
            },
            {
              emoji: "2",
              title: "Analyze (competitor-research cron)",
              description: "Cron harian rank-tracking + content crawl untuk deteksi movement & threats.",
            },
            {
              emoji: "3",
              title: "Notify (alert dispatcher)",
              description: "Perubahan signifikan → competitive alert → Telegram notif ke owner.",
            },
            {
              emoji: "4",
              title: "Boss Decision",
              description: "Approve counter-strategy via /queues atau tambah kompetitor baru untuk dipantau.",
            },
          ]}
          tips={[
            "Auction insights = data Google Ads langsung (akurat, harian).",
            "Competitor research = enrichment (DA, traffic, backlinks, perubahan mingguan).",
            "Tab Threats = kompetitor naik rank. Opportunities = kompetitor turun rank / kehilangan posisi.",
          ]}
          defaultOpen
        />

        <BlurFade delay={0.1} inView>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <HeroKpi
            label="Competitors Tracked"
            value={stats.totalTracked}
            icon={<Target className="size-5" />}
            sub={`${stats.clientsCovered} client dilacak`}
            hint={`${competitors.filter((c) => c.source === "auction_insights").length} dari auction insights`}
            tone={stats.totalTracked > 0 ? "ok" : "neutral"}
            variant="hero"
          />
          <HeroKpi
            label="Auction Insights Updated"
            value={stats.auctionsCount}
            icon={<Radar className="size-5" />}
            sub={stats.auctionsCount > 0 ? "Fresh data tersedia" : "Belum ada data"}
            hint="Source: Google Ads auction-insights"
            tone={stats.auctionsCount > 5 ? "ok" : stats.auctionsCount > 0 ? "warn" : "neutral"}
            variant="hero"
          />
          <HeroKpi
            label="Movement This Week"
            value={stats.movementsThisWeek}
            icon={<Activity className="size-5" />}
            sub={
              <>
                <span className="text-rose-600 dark:text-rose-400">↑ {stats.rising}</span>
                {" · "}
                <span className="text-emerald-600 dark:text-emerald-400">↓ {stats.falling}</span>
              </>
            }
            hint="Rank movement dalam 7 hari"
            tone={stats.rising > stats.falling ? "warn" : "ok"}
            variant="hero"
          />
          <HeroKpi
            label="Open Alerts"
            value={stats.openAlerts}
            icon={<Bell className="size-5" />}
            sub={stats.openAlerts > 0 ? "Butuh review" : "All clear"}
            hint="Severity un-resolved"
            tone={stats.openAlerts > 0 ? "bad" : "ok"}
            variant="hero"
          />
        </div>
        </BlurFade>

        <MagicCard className="border-border/60 bg-gradient-to-br from-card via-card to-muted/20">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(["byClient", "threats", "opportunities", "auction"] as TabKey[]).map((k) => {
                  const meta = TAB_META[k];
                  const Icon = meta.icon;
                  const active = tab === k;
                  const count =
                    k === "byClient"
                      ? filteredCompetitors.length
                      : k === "threats"
                      ? threats.length
                      : k === "opportunities"
                      ? opportunities.length
                      : auctions.length;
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
              {tab === "byClient" && (
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Eye className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search domain or client..."
                      className="h-8 w-56 pl-7 text-xs"
                    />
                  </div>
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
                {tab === "byClient" && <ByClientGrid competitors={filteredCompetitors} clients={clients} />}
                {tab === "threats" && <ThreatsList items={threats} />}
                {tab === "opportunities" && <OpportunitiesList items={opportunities} />}
                {tab === "auction" && <AuctionTable auctions={auctions} clients={clients} />}
              </motion.div>
            </AnimatePresence>
          </CardContent>
        </MagicCard>
      </div>
    </PageWrapper>
  );
}

function ByClientGrid({ competitors, clients }: { competitors: CompetitorRow[]; clients: { client_id: string; nama: string }[] }) {
  if (competitors.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-muted/20 p-12 text-center">
        <Target className="size-10 text-muted-foreground/40" />
        <h3 className="font-semibold">Belum ada kompetitor</h3>
        <p className="max-w-md text-sm text-muted-foreground">
          Jalankan <strong>Run Analysis Now</strong> untuk menarik data auction insights, atau tambahkan kompetitor secara manual via Clients page.
        </p>
      </div>
    );
  }

  const grouped: Record<string, CompetitorRow[]> = {};
  for (const c of competitors) {
    if (!grouped[c.client_id]) grouped[c.client_id] = [];
    grouped[c.client_id].push(c);
  }

  return (
    <StaggerList className="space-y-5">
      {Object.entries(grouped).map(([clientId, rows]) => {
        const client = clients.find((c) => c.client_id === clientId);
        const avgDA =
          rows.reduce((s, r) => s + (r.metrics?.domain_authority ?? 0), 0) / (rows.length || 1);
        const topThreat = [...rows].sort(
          (a, b) => (b.changes?.rank_change ?? 0) - (a.changes?.rank_change ?? 0)
        )[0];
        return (
          <StaggerItem key={clientId}>
            <MagicCard className="rounded-xl border border-border/60 bg-gradient-to-br from-card via-card to-muted/20 p-4 transition-all hover:border-violet-500/40 hover:shadow-lg hover:shadow-violet-500/5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex size-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500/20 to-violet-500/20 text-blue-600 dark:text-blue-300">
                    <Globe className="size-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">{client?.nama ?? clientId}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {rows.length} competitors · Avg DA {Math.round(avgDA)}
                    </div>
                  </div>
                </div>
                {topThreat && (topThreat.changes?.rank_change ?? 0) > 0 && (
                  <AdminBadge
                    tone="rose"
                    icon={<TrendingUp className="size-3" />}
                    pulse
                    label={`+${topThreat.changes?.rank_change} ${topThreat.domain}`}
                  />
                )}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {rows.slice(0, 12).map((c, i) => (
                  <CompetitorMiniCard key={c.id ?? c.domain ?? i} c={c} />
                ))}
              </div>
              {rows.length > 12 && (
                <div className="mt-2 text-center text-[11px] text-muted-foreground">
                  +{rows.length - 12} more competitors
                </div>
              )}
            </MagicCard>
          </StaggerItem>
        );
      })}
    </StaggerList>
  );
}

function CompetitorMiniCard({ c }: { c: CompetitorRow }) {
  const rankChange = c.changes?.rank_change ?? 0;
  const threat = rankChange > 0;
  return (
    <div className="group rounded-lg border border-border/40 bg-background p-2.5 transition-all hover:border-violet-500/40 hover:shadow-md">
      <div className="flex items-start justify-between gap-1.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <a
              href={`https://${c.domain}`}
              target="_blank"
              rel="noopener noreferrer"
              className="truncate text-xs font-semibold hover:text-violet-600 dark:hover:text-violet-300"
            >
              {c.domain}
            </a>
            <ExternalLink className="size-2.5 shrink-0 text-muted-foreground/60" />
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-[10px] text-muted-foreground">
            {c.metrics?.domain_authority != null && (
              <span>DA {Math.round(c.metrics.domain_authority)}</span>
            )}
            {c.metrics?.organic_traffic != null && (
              <span>· {Math.round(c.metrics.organic_traffic).toLocaleString()} traffic</span>
            )}
          </div>
        </div>
        {rankChange !== 0 && (
          <span
            className={`flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
              threat
                ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
            }`}
          >
            {threat ? <ArrowUpRight className="size-2.5" /> : <ArrowDownRight className="size-2.5" />}
            {Math.abs(rankChange)}
          </span>
        )}
      </div>
    </div>
  );
}

function ThreatsList({ items }: { items: Movement[] }) {
  if (items.length === 0) {
    return <EmptyHint emoji="🛡️" title="Tidak ada threat aktif" desc="Semua kompetitor stabil minggu ini." />;
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-border/60">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border/60 bg-gradient-to-r from-rose-500/10 via-rose-500/5 to-transparent text-left">
            <th className="px-3 py-2 font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">Client</th>
            <th className="px-3 py-2 font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">Domain</th>
            <th className="px-3 py-2 font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">Keyword</th>
            <th className="px-3 py-2 text-right font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">Rank</th>
            <th className="px-3 py-2 text-right font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">Δ</th>
            <th className="px-3 py-2 font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">Detected</th>
          </tr>
        </thead>
        <tbody>
          {items.map((m, i) => {
            const delta = m.movement ?? m.rank_change ?? 0;
            return (
              <tr key={i} className="border-b border-border/30 transition-colors hover:bg-rose-500/5">
                <td className="px-3 py-2">
                  <span className="font-mono text-[11px] text-muted-foreground">{m.client_id}</span>
                </td>
                <td className="px-3 py-2">
                  <span className="font-medium">{m.domain ?? m.competitor_domain ?? "—"}</span>
                </td>
                <td className="px-3 py-2 text-muted-foreground">{m.keyword ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m.rank ?? "—"}</td>
                <td className="px-3 py-2 text-right">
                  <span className="inline-flex items-center gap-0.5 rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                    <ArrowUpRight className="size-3" />+{Math.abs(delta)}
                  </span>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  {m.detected_at ? new Date(m.detected_at).toLocaleDateString() : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function OpportunitiesList({ items }: { items: Movement[] }) {
  if (items.length === 0) {
    return <EmptyHint emoji="🎯" title="Tidak ada opportunity" desc="Belum ada kompetitor yang kehilangan rank." />;
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-border/60">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border/60 bg-gradient-to-r from-emerald-500/10 via-emerald-500/5 to-transparent text-left">
            <th className="px-3 py-2 font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Client</th>
            <th className="px-3 py-2 font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Domain</th>
            <th className="px-3 py-2 font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Keyword</th>
            <th className="px-3 py-2 text-right font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Rank</th>
            <th className="px-3 py-2 text-right font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Δ</th>
            <th className="px-3 py-2 font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Detected</th>
          </tr>
        </thead>
        <tbody>
          {items.map((m, i) => {
            const delta = m.movement ?? m.rank_change ?? 0;
            return (
              <tr key={i} className="border-b border-border/30 transition-colors hover:bg-emerald-500/5">
                <td className="px-3 py-2">
                  <span className="font-mono text-[11px] text-muted-foreground">{m.client_id}</span>
                </td>
                <td className="px-3 py-2 font-medium">{m.domain ?? m.competitor_domain ?? "—"}</td>
                <td className="px-3 py-2 text-muted-foreground">{m.keyword ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m.rank ?? "—"}</td>
                <td className="px-3 py-2 text-right">
                  <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    <ArrowDownRight className="size-3" />-{Math.abs(delta)}
                  </span>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  {m.detected_at ? new Date(m.detected_at).toLocaleDateString() : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AuctionTable({ auctions, clients }: { auctions: AuctionInsight[]; clients: { client_id: string; nama: string }[] }) {
  if (auctions.length === 0) {
    return <EmptyHint emoji="📡" title="Auction Insights kosong" desc="Belum ada data auction insights. Tunggu cron berikutnya atau trigger manual." />;
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-border/60">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border/60 bg-gradient-to-r from-violet-500/10 via-violet-500/5 to-transparent text-left">
            <th className="px-3 py-2 font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">Client</th>
            <th className="px-3 py-2 font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">Competitor Domain</th>
            <th className="px-3 py-2 text-right font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">Impr. Share</th>
            <th className="px-3 py-2 text-right font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">Overlap</th>
            <th className="px-3 py-2 text-right font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">Pos. Above</th>
            <th className="px-3 py-2 text-right font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">Avg Pos.</th>
            <th className="px-3 py-2 font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">Captured</th>
          </tr>
        </thead>
        <tbody>
          {auctions.slice(0, 60).map((a, i) => {
            const impr = a.impression_share ?? 0;
            return (
              <tr key={i} className="border-b border-border/30 transition-colors hover:bg-violet-500/5">
                <td className="px-3 py-2">
                  <span className="font-mono text-[11px] text-muted-foreground">{a.client_id}</span>
                </td>
                <td className="px-3 py-2 font-medium">{a.competitor_domain ?? a.domain ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  <div className="inline-flex flex-col items-end gap-0.5">
                    <span>{impr.toFixed(1)}%</span>
                    <ProgressBarWithLabel value={impr} max={100} tone={impr > 20 ? "danger" : impr > 5 ? "warning" : "success"} />
                  </div>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{a.overlap_rate?.toFixed(1) ?? "—"}%</td>
                <td className="px-3 py-2 text-right tabular-nums">{a.position_above_rate?.toFixed(1) ?? "—"}%</td>
                <td className="px-3 py-2 text-right tabular-nums">{a.average_position?.toFixed(1) ?? "—"}</td>
                <td className="px-3 py-2 text-muted-foreground">
                  {a.captured_at ? new Date(a.captured_at).toLocaleDateString() : a.date ?? "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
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