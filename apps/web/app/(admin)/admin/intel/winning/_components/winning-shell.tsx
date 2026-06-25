"use client";

import { useMemo, useState, useTransition, useRef } from "react";
import { useModalKeyboard } from "@/lib/hooks/use-modal-keyboard";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Search,
  Pause,
  Clock,
  Check,
  X,
  Loader2,
  AlertTriangle,
  ExternalLink,
  TrendingUp,
  Trophy,
  Target,
  Building2,
  Sparkles,
  Play,
  ChevronDown,
  ChevronRight,
  Filter,
  ArrowUpDown,
  Inbox,
  Activity,
  Library,
  Brain,
  Eye,
  Undo2,
  CalendarClock,
  RefreshCw,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { BorderBeam } from "@/components/ui/magic/border-beam";
import { NumberTicker } from "@/components/ui/magic/number-ticker";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import {
  applyWinningRecommendation,
  skipWinningRecommendation,
  winningDirectAction,
  bulkApproveQueueItems,
  runAdminTask,
} from "@/lib/api/admin";
import { RelativeTime } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { StatusDot } from "@/components/admin/page-patterns";
import type {
  WinningCampaignsResponse,
  WinningCampaign,
  WinningRecommendation,
  RecommendationAction,
  WinningPattern,
  WinningPatternsResponse,
  PerformanceBucket,
} from "@/lib/api/winning-types";
import { cn } from "@/lib/utils";

interface Props {
  data: WinningCampaignsResponse | null;
  patterns?: WinningPatternsResponse | null;
  workers?: {
    workers: Array<{
      workerName: string;
      status: string;
      lastRun: string | null;
      lastSuccess: string | null;
      consecutiveFailures: number;
    }>;
  } | null;
}

type TabKey = "inbox" | "detected" | "applied" | "library";
type SortKey = "signal" | "cpa" | "conversions" | "spend";
type RecSortKey = "ai" | "lift" | "age";

const BUCKET_META: Record<
  PerformanceBucket,
  { label: string; emoji: string; tone: "ok" | "warn" | "bad" | "info" | "neutral"; color: string }
> = {
  champion: { label: "Juara", emoji: "🏆", tone: "ok", color: "from-amber-500 to-yellow-500" },
  winning: { label: "Menang", emoji: "🟢", tone: "ok", color: "from-emerald-500 to-teal-500" },
  strong: { label: "Kuat", emoji: "💪", tone: "info", color: "from-blue-500 to-indigo-500" },
  mixed: { label: "Perlu dicek", emoji: "🟡", tone: "warn", color: "from-amber-500 to-orange-500" },
  learning: { label: "Belajar", emoji: "⏳", tone: "neutral", color: "from-slate-500 to-zinc-500" },
  losing: { label: "Kalah", emoji: "🔴", tone: "bad", color: "from-rose-500 to-red-600" },
};

function fmtNum(n: number | null | undefined): string {
  if (!Number.isFinite(n as number)) return "—";
  return (n as number).toLocaleString("id-ID", { maximumFractionDigits: 0 });
}

function fmtCurrency(n: number | null | undefined): string {
  if (!Number.isFinite(n as number)) return "—";
  const v = n as number;
  if (v >= 1_000_000_000) return `Rp ${(v / 1_000_000_000).toFixed(1)}M`;
  if (v >= 1_000_000) return `Rp ${(v / 1_000_000).toFixed(1)}jt`;
  if (v >= 1_000) return `Rp ${Math.round(v / 1_000)}rb`;
  return `Rp ${Math.round(v)}`;
}

function fmtCurrencyFull(n: number | null | undefined): string {
  if (!Number.isFinite(n as number)) return "—";
  return `Rp ${Math.round(n as number).toLocaleString("id-ID")}`;
}

function fmtPct(n: number | null | undefined, digits = 1): string {
  if (!Number.isFinite(n as number)) return "—";
  return `${(n as number).toFixed(digits)}%`;
}

function daysAgo(iso: string | null | undefined): number {
  if (!iso) return Infinity;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return Infinity;
  return (Date.now() - t) / 86400000;
}

export function WinningShell({ data, patterns, workers }: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("inbox");
  const [search, setSearch] = useState("");
  const [bucketFilter, setBucketFilter] = useState<PerformanceBucket | "all">("all");
  const [sortBy, setSortBy] = useState<SortKey>("signal");
  const [recSortBy, setRecSortBy] = useState<RecSortKey>("ai");
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [bulkPending, setBulkPending] = useState(false);
  const [directPendingKey, setDirectPendingKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { kind: "pause"; recId: number; campaign: WinningCampaign }
    | { kind: "scale"; recId: number; campaign: WinningCampaign; pct: number }
    | null
  >(null);
  const [expandedClientId, setExpandedClientId] = useState<string | null>(null);
  const [selectedRecs, setSelectedRecs] = useState<Set<number>>(new Set());
  const [industryFilter, setIndustryFilter] = useState<string>("");
  const [rerunPending, setRerunPending] = useState(false);
  const [, startTransition] = useTransition();

  const summary = data?.summary;
  const recStats = data?.rec_stats;

  // ─── Derived data ────────────────────────────────────────────────────────────
  const allRecs = data?.recommendations ?? [];
  const pendingRecs = useMemo(
    () => allRecs.filter((r) => r.status === "pending"),
    [allRecs],
  );
  const appliedHistory = useMemo(
    () =>
      allRecs
        .filter((r) => r.status === "applied" || r.status === "rejected")
        .slice(0, 30),
    [allRecs],
  );
  const detectedToday = useMemo(() => {
    const cutoff = Date.now() - 86400000;
    return (data?.campaigns ?? []).filter((c) => {
      if (!c.latest_snapshot_at) return false;
      return Date.parse(c.latest_snapshot_at) >= cutoff;
    });
  }, [data]);

  const sortedPendingRecs = useMemo(() => {
    const list = [...pendingRecs];
    list.sort((a, b) => {
      switch (recSortBy) {
        case "lift": {
          const liftA = Math.max(
            0,
            ...a.actions.map((x) => extractLiftPct(x.expected_impact || "")),
          );
          const liftB = Math.max(
            0,
            ...b.actions.map((x) => extractLiftPct(x.expected_impact || "")),
          );
          return liftB - liftA;
        }
        case "age": {
          const ageA = daysAgo(a.generated_at);
          const ageB = daysAgo(b.generated_at);
          return ageB - ageA;
        }
        case "ai":
        default: {
          const aiA = a.high_priority_count / Math.max(1, a.action_count);
          const aiB = b.high_priority_count / Math.max(1, b.action_count);
          if (aiA !== aiB) return aiB - aiA;
          return b.action_count - a.action_count;
        }
      }
    });
    return list;
  }, [pendingRecs, recSortBy]);

  const detectedCampaigns = useMemo(() => {
    let list = data?.campaigns ?? [];
    if (bucketFilter !== "all") list = list.filter((c) => c.performance_bucket === bucketFilter);
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (c) =>
          (c.campaign_name || "").toLowerCase().includes(q) ||
          (c.client_name || "").toLowerCase().includes(q) ||
          (c.top_keyword || "").toLowerCase().includes(q),
      );
    }
    list = [...list].sort((a, b) => {
      switch (sortBy) {
        case "cpa":
          return (a.cpa || Infinity) - (b.cpa || Infinity);
        case "conversions":
          return (b.conversions_total || 0) - (a.conversions_total || 0);
        case "spend":
          return (b.spend_total || 0) - (a.spend_total || 0);
        case "signal":
        default:
          return (b.signal_quality || 0) - (a.signal_quality || 0);
      }
    });
    return list;
  }, [data, search, bucketFilter, sortBy]);

  const detectedGrouped = useMemo(() => {
    const groups = new Map<
      string,
      { client_name: string | null; campaigns: WinningCampaign[] }
    >();
    for (const c of detectedCampaigns) {
      if (!groups.has(c.client_id))
        groups.set(c.client_id, { client_name: c.client_name, campaigns: [] });
      groups.get(c.client_id)!.campaigns.push(c);
    }
    return [...groups.entries()].map(([clientId, group]) => ({ clientId, ...group }));
  }, [detectedCampaigns]);

  const recByClient = useMemo(() => {
    const m: Record<string, WinningRecommendation> = {};
    for (const r of pendingRecs) if (!m[r.client_id]) m[r.client_id] = r;
    return m;
  }, [pendingRecs]);

  // ─── Worker heartbeat for workflow header ────────────────────────────────────
  const workerMap = useMemo(() => {
    const m: Record<string, { status: string; lastRun: string | null; lastSuccess: string | null }> = {};
    for (const w of workers?.workers ?? []) m[w.workerName] = w;
    return m;
  }, [workers]);

  // ─── Metrics ─────────────────────────────────────────────────────────────────
  const total = summary?.total_campaigns ?? 0;
  const winners = summary?.winning ?? 0;
  const strong = summary?.strong ?? 0;
  const champion = (summary as { champion?: number })?.champion ?? 0;
  const totalSpend = summary?.total_spend_30d ?? 0;
  const totalConv = summary?.total_conversions_30d ?? 0;
  const cpa = totalConv > 0 ? totalSpend / totalConv : 0;
  const avgCpa = summary?.avg_cpa ?? 0;
  const avgCtr = summary?.avg_ctr ?? 0;
  const avgSignal = summary?.avg_signal_quality ?? 0;
  const totalClients = summary?.total_clients ?? 0;
  const pendingCount = recStats?.pending ?? 0;
  const appliedCount = recStats?.applied ?? 0;
  const winRate = total > 0 ? ((winners + strong + champion) / total) * 100 : 0;

  // ─── KPI extras (week comparison) ────────────────────────────────────────────
  const detectedThisWeek = useMemo(() => {
    const cutoff = Date.now() - 7 * 86400000;
    const cur = (data?.campaigns ?? []).filter((c) =>
      c.latest_snapshot_at ? Date.parse(c.latest_snapshot_at) >= cutoff : false,
    ).length;
    return cur;
  }, [data]);
  const detectedLastWeek = useMemo(() => {
    const curCutoff = Date.now() - 7 * 86400000;
    const prevCutoff = Date.now() - 14 * 86400000;
    const cur = (data?.campaigns ?? []).filter((c) =>
      c.latest_snapshot_at ? Date.parse(c.latest_snapshot_at) >= curCutoff : false,
    );
    const prev = (data?.campaigns ?? []).filter((c) => {
      if (!c.latest_snapshot_at) return false;
      const t = Date.parse(c.latest_snapshot_at);
      return t < curCutoff && t >= prevCutoff;
    });
    return { cur: cur.length, prev: prev.length };
  }, [data]);

  const potentialCpaSavings = useMemo(() => {
    let s = 0;
    for (const r of pendingRecs) {
      const cpaBefore = (r as { avg_cpa_before?: number | null }).avg_cpa_before ?? 0;
      const cpaAfter = (r as { avg_cpa_after?: number | null }).avg_cpa_after ?? 0;
      if (cpaBefore > 0 && cpaAfter > 0 && cpaAfter < cpaBefore) {
        s += (cpaBefore - cpaAfter) * Math.max(1, r.action_count);
      }
    }
    return s;
  }, [pendingRecs]);

  const appliedThisWeekCount = useMemo(() => {
    const cutoff = Date.now() - 7 * 86400000;
    return (appliedHistory ?? []).filter((r) =>
      r.applied_at ? Date.parse(r.applied_at) >= cutoff : false,
    ).length;
  }, [appliedHistory]);

  // ─── Handlers ────────────────────────────────────────────────────────────────
  async function handleApply(id: number) {
    setPendingId(id);
    setActionError(null);
    setActionNotice(null);
    const r = await applyWinningRecommendation(id);
    setPendingId(null);
    if (!r.ok) {
      setActionError(r.error || "Failed to apply");
      return;
    }
    setActionNotice(
      `Strategi AI masuk queue → butuh approval di /admin/queues → worker eksekusi ke Google Ads.`,
    );
    startTransition(() => router.refresh());
  }

  async function handleBulkApproveSelected() {
    if (selectedRecs.size === 0) return;
    setBulkPending(true);
    setActionError(null);
    const ids = Array.from(selectedRecs);
    const r = await bulkApproveQueueItems(ids);
    setBulkPending(false);
    if (!r.ok) {
      setActionError(r.error || "Bulk approve gagal");
      return;
    }
    setActionNotice(
      `✓ ${r.count ?? ids.length} queue item(s) disetujui. Worker akan eksekusi.`,
    );
    setSelectedRecs(new Set());
    startTransition(() => router.refresh());
  }

  async function handleBulkApplyAllPending() {
    if (pendingRecs.length === 0) return;
    setBulkPending(true);
    setActionError(null);
    let ok = 0;
    let fail = 0;
    for (const rec of pendingRecs) {
      const r = await applyWinningRecommendation(rec.id);
      if (r.ok) ok++;
      else fail++;
    }
    setBulkPending(false);
    setActionNotice(
      `✓ ${ok} rekomendasi diterapkan ke queue${fail > 0 ? ` · ${fail} gagal` : ""}.`,
    );
    startTransition(() => router.refresh());
  }

  async function handleSkip(id: number) {
    setPendingId(id);
    setActionError(null);
    const r = await skipWinningRecommendation(id);
    setPendingId(null);
    if (!r.ok) {
      setActionError(r.error || "Failed to skip");
      return;
    }
    startTransition(() => router.refresh());
  }

  async function handleDefer(id: number) {
    setPendingId(id);
    setActionError(null);
    const r = await skipWinningRecommendation(id, "deferred 7 days");
    setPendingId(null);
    if (!r.ok) {
      setActionError(r.error || "Failed to defer");
      return;
    }
    setActionNotice(`⏸ Rekomendasi #${id} ditunda 7 hari.`);
    startTransition(() => router.refresh());
  }

  async function handleDirectAction() {
    if (!confirmAction) return;
    const key = `${confirmAction.kind}-${confirmAction.recId}-${confirmAction.campaign.campaign_id}`;
    setDirectPendingKey(key);
    setActionError(null);
    const r = await winningDirectAction(confirmAction.recId, {
      action: confirmAction.kind === "pause" ? "pause" : "scale_up",
      campaign_id: confirmAction.campaign.campaign_id,
      campaign_name: confirmAction.campaign.campaign_name || confirmAction.campaign.campaign_id,
      value: confirmAction.kind === "scale" ? confirmAction.pct : undefined,
    });
    setDirectPendingKey(null);
    const verb = confirmAction.kind === "pause" ? "Pause" : `Scale up +${confirmAction.pct}%`;
    const queueId = (r as { queue_item_id?: number })?.queue_item_id;
    setConfirmAction(null);
    if (!r.ok) {
      setActionError(r.error || "Failed");
      return;
    }
    setActionNotice(
      `${verb} untuk "${confirmAction.campaign.campaign_name || confirmAction.campaign.campaign_id}" → queue item #${queueId}. Cek di /admin/queues.`,
    );
    startTransition(() => router.refresh());
  }

  async function handleRerunEngine() {
    setRerunPending(true);
    setActionError(null);
    const r = await runAdminTask("google-ads-winning-engine");
    setRerunPending(false);
    if (!r.ok) {
      setActionError(r.error || "Failed to trigger winning engine");
      return;
    }
    setActionNotice(
      "✓ Winning engine dipicu. Hasil akan keluar dalam 5-10 menit — refresh page.",
    );
    startTransition(() => router.refresh());
  }

  async function handleMarkReviewed(campaign: WinningCampaign) {
    setPendingId(campaign.id);
    setActionError(null);
    const r = await winningDirectAction(0, {
      action: "pause",
      campaign_id: campaign.campaign_id,
      campaign_name: campaign.campaign_name || campaign.campaign_id,
      note: `Reviewed by Boss: ${campaign.client_id} ${campaign.campaign_id}`,
    });
    setPendingId(null);
    if (!r.ok) {
      setActionError(r.error || "Mark reviewed gagal");
      return;
    }
    setActionNotice(`✓ Campaign ditandai reviewed.`);
    startTransition(() => router.refresh());
  }

  function toggleRecSelected(id: number) {
    setSelectedRecs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (!data) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          Backend <code>/api/admin/winning-campaigns</code> tidak merespons. Cek{" "}
          <code>pm2 logs agency-os</code>.
        </CardContent>
      </Card>
    );
  }

  const winStatus =
    total === 0
      ? "Belum ada data. Tunggu worker campaign-dna selesai first run."
      : winRate >= 70
        ? `🟢 ${winRate.toFixed(0)}% win rate — portfolio sehat!`
        : winRate >= 40
          ? `🟡 ${winRate.toFixed(0)}% win rate — perlu optimasi`
          : `🔴 ${winRate.toFixed(0)}% win rate — banyak campaign perlu perhatian`;

  const detectedDelta = detectedLastWeek.prev > 0
    ? Math.round(((detectedLastWeek.cur - detectedLastWeek.prev) / detectedLastWeek.prev) * 100)
    : null;

  return (
    <div className="space-y-6">
      {/* ── HERO HEADER ─────────────────────────────────────────────────── */}
      <BlurFade delay={0} inView>
      <div className="relative overflow-hidden rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-emerald-500/10 via-transparent to-transparent p-6">
        <div className="absolute -right-12 -top-12 size-48 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              <Trophy className="size-3.5" />
              <span>Intelligence / Winning Campaigns</span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight">
              <span className="bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500 bg-clip-text text-transparent">
                Winning Campaigns Workflow
              </span>
            </h1>
            <p className="text-sm text-muted-foreground">{winStatus}</p>
            {summary?.last_updated_at && (
              <p className="text-xs text-muted-foreground pt-1">
                <Clock className="size-3 inline mr-1" />
                Data update <RelativeTime iso={summary.last_updated_at} /> · {totalClients} clients
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleRerunEngine}
              disabled={rerunPending}
              className="gap-1.5"
              title="Trigger winning-engine worker manual"
            >
              {rerunPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              Run Analysis Now
            </Button>
            <Button variant="ghost" size="sm" asChild className="gap-1.5">
              <Link href="/admin/queues">
                <Inbox className="size-3.5" />
                Approval Queue
              </Link>
            </Button>
          </div>
        </div>
      </div>
      </BlurFade>

      {/* ── WORKFLOW HEADER (4-step indicator) ─────────────────────────── */}
      <WorkflowHeader
        pendingCount={pendingCount}
        appliedCount={appliedCount}
        detectedToday={detectedToday.length}
        workerMap={workerMap}
      />

      {/* ── HERO KPI (4 cards) ─────────────────────────────────────────── */}
      <BlurFade delay={0.1} inView>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <HeroKpiCard
          label="Winning Detected (7d)"
          value={fmtNum(detectedThisWeek)}
          icon={<Trophy className="size-4" />}
          tone="ok"
          hint={
            detectedDelta !== null ? (
              <span
                className={
                  detectedDelta >= 0
                    ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                    : "text-rose-600 dark:text-rose-400 font-semibold"
                }
              >
                {detectedDelta >= 0 ? "↑" : "↓"} {Math.abs(detectedDelta)}% vs last week
              </span>
            ) : (
              <span className="text-muted-foreground">first week baseline</span>
            )
          }
        />
        <HeroKpiCard
          label="Pending Your Approval"
          value={fmtNum(pendingCount)}
          icon={<Clock className="size-4" />}
          tone={pendingCount > 0 ? "warn" : "ok"}
          hint={
            pendingCount > 0
              ? potentialCpaSavings > 0
                ? `${fmtCurrency(potentialCpaSavings)} CPA saving potential`
                : "Review & approve sekarang"
              : "Inbox bersih ✓"
          }
        />
        <HeroKpiCard
          label="Applied This Week"
          value={fmtNum(appliedThisWeekCount)}
          icon={<Check className="size-4" />}
          tone="info"
          hint={`${fmtNum(appliedCount)} total applied`}
        />
        <HeroKpiCard
          label="Win Rate"
          value={fmtPct(winRate, 0)}
          icon={<Target className="size-4" />}
          tone={winRate >= 70 ? "ok" : winRate >= 40 ? "warn" : "bad"}
          hint={`${winners + strong + champion}/${total} campaign winning`}
        />
      </div>
      </BlurFade>

      {/* ── ACTION ERROR/NOTICE ────────────────────────────────────────── */}
      {actionError && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertTriangle className="size-4 shrink-0" /> {actionError}
        </div>
      )}
      {actionNotice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
          <Check className="size-4 shrink-0 mt-0.5" /> {actionNotice}
        </div>
      )}

      {/* ── WORKFLOW GUIDE ─────────────────────────────────────────────── */}
      <WorkflowGuide
        title="Cara kerja Winning Campaigns workflow"
        steps={[
          {
            emoji: "1",
            title: "DETECT — ads-monitor cron (setiap 2 jam)",
            description:
              "Worker patrol → cek campaigns semua client → tulis ads_snapshots + campaign_dna. Hasil: campaign baru terdeteksi winning/champion.",
          },
          {
            emoji: "2",
            title: "ANALYZE — winning-engine cron (Senin 09:00)",
            description:
              "Engine analisis pattern DNA winning → hasilkan rekomendasi per client dengan action items + expected impact.",
          },
          {
            emoji: "3",
            title: "APPROVE — Boss klik tombol di Inbox",
            description:
              "Review rekomendasi di tab Inbox. Approve → strategy_action_queue. Worker apply ke Google Ads pada cron Mon 07:00 + setiap 2 jam.",
          },
          {
            emoji: "4",
            title: "APPLY — worker cron (setiap 2 jam + harian)",
            description:
              "Strategist runner eksekusi queue item ke Google Ads. Update campaign mutation. Catat metric_after untuk validasi dampak.",
          },
        ]}
        tips={[
          "Bulk approve rekomendasi low-risk (HIGH confidence, expected lift > 10%) untuk hemat waktu.",
          "Set CPA target lebih ketat dari client.target_cpa → winning campaign akan terdeteksi otomatis lebih awal.",
          "Re-run analysis setelah perubahan budget besar atau campaign launch baru.",
          "Tab Patterns Library = pattern yang terbukti winning ≥ 67% success rate & ≥ 3 evidence. Apply ke client lain.",
        ]}
      />

      {/* ── TABS ───────────────────────────────────────────────────────── */}
      <TabsBar
        tab={tab}
        setTab={setTab}
        pendingCount={pendingCount}
        detectedCount={detectedToday.length}
        appliedCount={appliedHistory.length}
        patternCount={patterns?.patterns?.length ?? 0}
      />

      {tab === "inbox" && (
        <RecommendationsInbox
          recs={sortedPendingRecs}
          pendingId={pendingId}
          bulkPending={bulkPending}
          selectedRecs={selectedRecs}
          toggleSelect={toggleRecSelected}
          onApply={handleApply}
          onSkip={handleSkip}
          onDefer={handleDefer}
          onBulkApproveSelected={handleBulkApproveSelected}
          onBulkApplyAll={handleBulkApplyAllPending}
          recSortBy={recSortBy}
          setRecSortBy={setRecSortBy}
        />
      )}

      {tab === "detected" && (
        <DetectedToday
          grouped={detectedGrouped}
          bucketFilter={bucketFilter}
          setBucketFilter={setBucketFilter}
          sortBy={sortBy}
          setSortBy={setSortBy}
          search={search}
          setSearch={setSearch}
          expandedClientId={expandedClientId}
          setExpandedClientId={setExpandedClientId}
          recByClient={recByClient}
          onPause={(recId, c) => setConfirmAction({ kind: "pause", recId, campaign: c })}
          onScale={(recId, c, pct) => setConfirmAction({ kind: "scale", recId, campaign: c, pct })}
          onMarkReviewed={handleMarkReviewed}
          directPendingKey={directPendingKey}
          totalCount={data?.campaigns?.length ?? 0}
        />
      )}

      {tab === "applied" && (
        <AppliedHistory items={appliedHistory} />
      )}

      {tab === "library" && (
        <PatternsLibrary
          patterns={patterns}
          industryFilter={industryFilter}
          setIndustryFilter={setIndustryFilter}
        />
      )}

      {/* ── CONFIRM MODAL ──────────────────────────────────────────────── */}
      {confirmAction && (
        <ConfirmModal
          action={confirmAction}
          isLoading={directPendingKey !== null}
          onCancel={() => setConfirmAction(null)}
          onConfirm={handleDirectAction}
          onPctChange={(pct) =>
            setConfirmAction((prev) => (prev && prev.kind === "scale" ? { ...prev, pct } : prev))
          }
        />
      )}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
   WORKFLOW HEADER — 4-step indicator
   ════════════════════════════════════════════════════════════════════════════ */

function WorkflowHeader({
  pendingCount,
  appliedCount,
  detectedToday,
  workerMap,
}: {
  pendingCount: number;
  appliedCount: number;
  detectedToday: number;
  workerMap: Record<string, { status: string; lastRun: string | null; lastSuccess: string | null }>;
}) {
  const adsPatrol = workerMap["ads-patrol"];
  const winningEngine = workerMap["google-ads-winning-engine"];
  const strategyRunner = workerMap["strategist-action-runner"];
  const queueProcessor = workerMap["queue-processor"];

  return (
    <MagicCard className="relative overflow-hidden border-violet-500/20 bg-gradient-to-br from-violet-500/5 via-transparent to-transparent">
      <BorderBeam size={100} duration={8} colorFrom="#8b5cf6" colorTo="#6366f1" />
      <CardContent className="p-4">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
          <WorkflowStep
            step={1}
            label="DETECT"
            icon={<Activity className="size-4" />}
            description="ads-monitor"
            cadence="0 */2 *"
            lastRun={adsPatrol?.lastRun ?? null}
            status={adsPatrol?.status === "success" ? "ok" : "info"}
            metric={detectedToday > 0 ? `${detectedToday} hari ini` : "idle"}
          />
          <WorkflowStep
            step={2}
            label="ANALYZE"
            icon={<Brain className="size-4" />}
            description="winning-engine"
            cadence="Mon 09:00"
            lastRun={winningEngine?.lastRun ?? null}
            status={winningEngine?.status === "success" ? "ok" : "warn"}
            metric={winningEngine?.lastSuccess ? "ran" : "belum jalan"}
          />
          <WorkflowStep
            step={3}
            label="APPROVE"
            icon={<Inbox className="size-4" />}
            description="Boss klik"
            cadence="manual"
            lastRun={null}
            status={pendingCount === 0 ? "ok" : "warn"}
            metric={pendingCount > 0 ? `${pendingCount} pending` : "clear ✓"}
          />
          <WorkflowStep
            step={4}
            label="APPLY"
            icon={<Play className="size-4" />}
            description="strategist-runner"
            cadence="15 */2 *"
            lastRun={strategyRunner?.lastRun ?? queueProcessor?.lastRun ?? null}
            status={strategyRunner?.status === "success" || queueProcessor?.status === "success" ? "ok" : "warn"}
            metric={`${appliedCount} applied`}
          />
        </div>
      </CardContent>
    </MagicCard>
  );
}

function WorkflowStep({
  step,
  label,
  icon,
  description,
  cadence,
  lastRun,
  status,
  metric,
}: {
  step: number;
  label: string;
  icon: React.ReactNode;
  description: string;
  cadence: string;
  lastRun: string | null;
  status: "ok" | "warn" | "info" | "bad";
  metric: string;
}) {
  const borderColor = {
    ok: "border-emerald-500/30",
    warn: "border-amber-500/30",
    info: "border-blue-500/30",
    bad: "border-rose-500/30",
  }[status];
  const labelColor = {
    ok: "text-emerald-600 dark:text-emerald-400",
    warn: "text-amber-600 dark:text-amber-400",
    info: "text-blue-600 dark:text-blue-400",
    bad: "text-rose-600 dark:text-rose-400",
  }[status];
  return (
    <div className={cn("relative rounded-lg border p-3", borderColor)}>
      <div className="flex items-start gap-2">
        <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-background/80 text-xs font-bold ring-1 ring-current">
          {step}
        </div>
        <div className="min-w-0 flex-1">
          <div className={cn("text-[10px] font-bold uppercase tracking-wider", labelColor)}>
            {label}
          </div>
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            {icon}
            <span>{description}</span>
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
            <span className="font-mono">{cadence}</span>
            <StatusDot status={status === "warn" || status === "bad" ? "warn" : status === "ok" ? "ok" : "info"} size="sm" />
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">
              {lastRun ? <RelativeTime iso={lastRun} /> : "—"}
            </span>
            <span className="font-bold tabular-nums">{metric}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
   HERO KPI CARD
   ════════════════════════════════════════════════════════════════════════════ */

function HeroKpiCard({
  label,
  value,
  icon,
  tone,
  hint,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  tone: "ok" | "warn" | "bad" | "info" | "neutral";
  hint?: React.ReactNode;
}) {
  const toneClass = {
    ok: "border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 to-transparent",
    warn: "border-amber-500/30 bg-gradient-to-br from-amber-500/10 to-transparent",
    bad: "border-rose-500/30 bg-gradient-to-br from-rose-500/10 to-transparent",
    info: "border-blue-500/30 bg-gradient-to-br from-blue-500/10 to-transparent",
    neutral: "border-border bg-card",
  }[tone];
  const valueClass = {
    ok: "text-emerald-600 dark:text-emerald-400",
    warn: "text-amber-600 dark:text-amber-400",
    bad: "text-rose-600 dark:text-rose-400",
    info: "text-blue-600 dark:text-blue-400",
    neutral: "text-foreground",
  }[tone];
  return (
    <MagicCard
      className={cn(
        "relative overflow-hidden rounded-xl border p-4 transition-all hover:shadow-md",
        toneClass,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {label}
          </div>
          <div className={cn("mt-1 text-2xl font-bold tabular-nums tracking-tight", valueClass)}>
            {value}
          </div>
          {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
        </div>
        <div
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-lg",
            {
              ok: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
              warn: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
              bad: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
              info: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
              neutral: "bg-muted text-muted-foreground",
            }[tone],
          )}
        >
          {icon}
        </div>
      </div>
    </MagicCard>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
   TABS BAR
   ════════════════════════════════════════════════════════════════════════════ */

function TabsBar({
  tab,
  setTab,
  pendingCount,
  detectedCount,
  appliedCount,
  patternCount,
}: {
  tab: TabKey;
  setTab: (t: TabKey) => void;
  pendingCount: number;
  detectedCount: number;
  appliedCount: number;
  patternCount: number;
}) {
  const tabs: Array<{ key: TabKey; label: string; icon: React.ReactNode; count: number; pulse?: boolean }> = [
    { key: "inbox", label: "Recommendations Inbox", icon: <Inbox className="size-3.5" />, count: pendingCount, pulse: pendingCount > 0 },
    { key: "detected", label: "Detected Today", icon: <Activity className="size-3.5" />, count: detectedCount },
    { key: "applied", label: "Applied History", icon: <Check className="size-3.5" />, count: appliedCount },
    { key: "library", label: "Winning Patterns", icon: <Library className="size-3.5" />, count: patternCount },
  ];
  return (
    <div className="flex flex-wrap gap-2 border-b border-border">
      {tabs.map((t) => {
        const active = t.key === tab;
        return (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={cn(
              "flex items-center gap-2 rounded-t-md px-4 py-2 text-sm font-medium transition-colors",
              active
                ? "border-b-2 border-emerald-500 bg-emerald-500/5 text-foreground"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/40",
            )}
          >
            {t.icon}
            <span>{t.label}</span>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums",
                active ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground",
              )}
            >
              {t.pulse && <span className="size-1.5 rounded-full bg-rose-500 animate-pulse" />}
              {fmtNum(t.count)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
   TAB 1: RECOMMENDATIONS INBOX
   ════════════════════════════════════════════════════════════════════════════ */

function RecommendationsInbox({
  recs,
  pendingId,
  bulkPending,
  selectedRecs,
  toggleSelect,
  onApply,
  onSkip,
  onDefer,
  onBulkApproveSelected,
  onBulkApplyAll,
  recSortBy,
  setRecSortBy,
}: {
  recs: WinningRecommendation[];
  pendingId: number | null;
  bulkPending: boolean;
  selectedRecs: Set<number>;
  toggleSelect: (id: number) => void;
  onApply: (id: number) => void;
  onSkip: (id: number) => void;
  onDefer: (id: number) => void;
  onBulkApproveSelected: () => void;
  onBulkApplyAll: () => void;
  recSortBy: RecSortKey;
  setRecSortBy: (s: RecSortKey) => void;
}) {
  if (recs.length === 0) {
    return (
      <Card>
        <CardContent className="p-12 text-center">
          <Check className="size-12 mx-auto text-emerald-500/40 mb-3" />
          <p className="text-base font-semibold">Inbox bersih ✓</p>
          <p className="text-sm text-muted-foreground mt-1">
            Tidak ada rekomendasi yang menunggu approval. Tunggu winning-engine Senin 09:00.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <ArrowUpDown className="size-3.5" />
            <span>Sort:</span>
          </div>
          <select
            value={recSortBy}
            onChange={(e) => setRecSortBy(e.target.value as RecSortKey)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="ai">AI confidence</option>
            <option value="lift">Expected lift</option>
            <option value="age">Age (oldest first)</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          {selectedRecs.size > 0 && (
            <Button
              size="sm"
              variant="default"
              disabled={bulkPending}
              onClick={onBulkApproveSelected}
              className="gap-1.5"
            >
              {bulkPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Check className="size-3.5" />
              )}
              Approve Selected ({selectedRecs.size})
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={bulkPending}
            onClick={onBulkApplyAll}
            className="gap-1.5"
          >
            {bulkPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Sparkles className="size-3.5" />
            )}
            Apply All ({recs.length})
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {recs.map((rec) => (
          <RecommendationCard
            key={rec.id}
            rec={rec}
            isLoading={pendingId === rec.id}
            isSelected={selectedRecs.has(rec.id)}
            onToggleSelect={() => toggleSelect(rec.id)}
            onApply={onApply}
            onSkip={onSkip}
            onDefer={onDefer}
          />
        ))}
      </div>
    </div>
  );
}

/* ───────────────── Recommendation Card ───────────────── */
function RecommendationCard({
  rec,
  isUrgent: _isUrgent = false,
  isLoading,
  isSelected,
  onToggleSelect,
  onApply,
  onSkip,
  onDefer,
}: {
  rec: WinningRecommendation;
  isUrgent?: boolean;
  isLoading: boolean;
  isSelected: boolean;
  onToggleSelect: () => void;
  onApply: (id: number) => void;
  onSkip: (id: number) => void;
  onDefer: (id: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const highPriority = rec.actions.filter((a) =>
    ["high", "critical"].includes((a.priority || "").toLowerCase()),
  );
  const top3 = highPriority.length > 0 ? highPriority.slice(0, 3) : rec.actions.slice(0, 3);
  const clientName = rec.client_name || rec.client_id.slice(0, 20);
  const isHighUrgency = rec.high_priority_count >= 3;
  const maxLift = Math.max(0, ...rec.actions.map((x) => extractLiftPct(x.expected_impact || "")));
  const aiConfidence = Math.round((rec.high_priority_count / Math.max(1, rec.action_count)) * 100);

  return (
    <div
      className={cn(
        "rounded-xl border p-4 transition-all hover:shadow-md",
        isHighUrgency
          ? "border-rose-500/30 bg-gradient-to-br from-rose-500/5 to-transparent"
          : "border-border bg-card",
        isSelected && "ring-2 ring-emerald-500/40 border-emerald-500/40",
      )}
    >
      <div className="flex items-start justify-between mb-3">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={onToggleSelect}
            disabled={isLoading}
            className="size-4 cursor-pointer accent-emerald-500"
            aria-label={`Select recommendation for ${clientName}`}
          />
          <Link
            href={`/admin/clients/${rec.client_id}`}
            className="font-semibold text-foreground truncate hover:underline"
          >
            {clientName}
          </Link>
          {isHighUrgency && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-xs font-bold text-rose-700 dark:text-rose-300 ring-1 ring-rose-500/30">
              <span className="size-1.5 rounded-full bg-rose-500 animate-pulse" />
              {rec.high_priority_count} HIGH
            </span>
          )}
          <span className="text-xs text-muted-foreground whitespace-nowrap">
            {rec.action_count} saran
          </span>
        </div>
      </div>

      {/* Confidence / Lift / Age badges */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <Badge tone="violet" icon={<Brain className="size-2.5" />}>
          AI {aiConfidence}%
        </Badge>
        {maxLift > 0 && (
          <Badge tone="emerald" icon={<TrendingUp className="size-2.5" />}>
            +{maxLift.toFixed(0)}% lift
          </Badge>
        )}
        {rec.generated_at && (
          <Badge tone="slate" icon={<Clock className="size-2.5" />}>
            {daysAgo(rec.generated_at) < 1
              ? "today"
              : `${Math.floor(daysAgo(rec.generated_at))}d ago`}
          </Badge>
        )}
      </div>

      <ul className="space-y-1.5">
        {top3.map((a, i) => (
          <li key={i} className="text-sm flex items-start gap-2">
            <span
              className={cn(
                "mt-1.5 size-1.5 shrink-0 rounded-full",
                ["high", "critical"].includes((a.priority || "").toLowerCase())
                  ? "bg-rose-500"
                  : "bg-muted-foreground",
              )}
            />
            <span className="flex-1 text-foreground/90">{humanizeAction(a)}</span>
            {a.expected_impact && (
              <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium shrink-0">
                {a.expected_impact}
              </span>
            )}
          </li>
        ))}
      </ul>

      {rec.action_count > top3.length && (
        <button
          onClick={() => setExpanded(!expanded)}
          className="mt-2 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          {expanded ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          {expanded ? "Sembunyikan" : `Lihat ${rec.action_count - top3.length} saran lainnya`}
        </button>
      )}
      <AnimatePresence>
        {expanded && (
          <motion.ul
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="mt-2 space-y-1 overflow-hidden border-t pt-2"
          >
            {rec.actions.slice(top3.length).map((a, i) => (
              <li
                key={i}
                className="text-xs text-muted-foreground flex items-start gap-2"
              >
                <span className="mt-1 size-1 rounded-full bg-muted-foreground/50 shrink-0" />
                {humanizeAction(a)}
                {a.expected_impact && (
                  <span className="text-emerald-600 dark:text-emerald-400 shrink-0">
                    · {a.expected_impact}
                  </span>
                )}
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>

      {/* Actions */}
      <div className="mt-3 pt-3 border-t flex flex-wrap items-center justify-between gap-2">
        {rec.generated_at && (
          <span className="text-[11px] text-muted-foreground">
            Dibuat <RelativeTime iso={rec.generated_at} />
          </span>
        )}
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            disabled={isLoading}
            onClick={() => onDefer(rec.id)}
            className="h-7 gap-1 text-xs"
            title="Tunda 7 hari"
          >
            <CalendarClock className="size-3" /> Defer 7d
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={isLoading}
            onClick={() => onSkip(rec.id)}
            className="h-7 gap-1 text-xs"
          >
            {isLoading ? <Loader2 className="size-3 animate-spin" /> : <X className="size-3" />}
            Reject
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={isLoading}
            onClick={() => onApply(rec.id)}
            className="h-7 gap-1 text-xs"
          >
            {isLoading ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Check className="size-3" />
            )}
            Approve &amp; Apply
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
   TAB 2: DETECTED TODAY
   ════════════════════════════════════════════════════════════════════════════ */

function DetectedToday({
  grouped,
  bucketFilter,
  setBucketFilter,
  sortBy,
  setSortBy,
  search,
  setSearch,
  expandedClientId,
  setExpandedClientId,
  recByClient,
  onPause,
  onScale,
  onMarkReviewed,
  directPendingKey,
  totalCount,
}: {
  grouped: Array<{ clientId: string; client_name: string | null; campaigns: WinningCampaign[] }>;
  bucketFilter: PerformanceBucket | "all";
  setBucketFilter: (b: PerformanceBucket | "all") => void;
  sortBy: SortKey;
  setSortBy: (s: SortKey) => void;
  search: string;
  setSearch: (s: string) => void;
  expandedClientId: string | null;
  setExpandedClientId: (id: string | null) => void;
  recByClient: Record<string, WinningRecommendation>;
  onPause: (recId: number, c: WinningCampaign) => void;
  onScale: (recId: number, c: WinningCampaign, pct: number) => void;
  onMarkReviewed: (c: WinningCampaign) => void;
  directPendingKey: string | null;
  totalCount: number;
}) {
  if (totalCount === 0) {
    return (
      <Card>
        <CardContent className="p-12 text-center">
          <Activity className="size-12 mx-auto text-muted-foreground/30 mb-3" />
          <p className="text-base font-semibold">Belum ada campaign terdeteksi.</p>
          <p className="text-sm text-muted-foreground mt-1">
            Tunggu worker campaign-dna first run.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-[200px]">
          <Search className="h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search campaign name, client, or keyword…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9"
          />
        </div>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortKey)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="signal">Sort: Signal Quality</option>
          <option value="cpa">Sort: CPA (low→high)</option>
          <option value="conversions">Sort: Conversions</option>
          <option value="spend">Sort: Spend (high→low)</option>
        </select>
      </div>

      {/* Bucket pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Filter className="size-3.5 text-muted-foreground" />
        {(["all", "champion", "winning", "strong", "mixed", "learning", "losing"] as Array<
          PerformanceBucket | "all"
        >).map((b) => {
          const meta = b === "all" ? null : BUCKET_META[b];
          const active = bucketFilter === b;
          return (
            <button
              key={b}
              onClick={() => setBucketFilter(b)}
              className={cn(
                "flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors",
                active
                  ? "bg-primary/15 text-primary ring-1 ring-primary/30"
                  : "hover:bg-muted/60",
              )}
            >
              {meta && <span>{meta.emoji}</span>}
              <span>{b === "all" ? "Semua" : meta?.label}</span>
            </button>
          );
        })}
      </div>

      {grouped.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center">
            <Search className="size-12 mx-auto text-muted-foreground/30 mb-3" />
            <p className="text-base font-semibold">Tidak ada campaign match filter.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {grouped.map((group) => (
            <ClientCampaignGroup
              key={group.clientId}
              clientId={group.clientId}
              clientName={group.client_name}
              campaigns={group.campaigns}
              defaultExpanded={grouped.length === 1 || expandedClientId === group.clientId}
              onToggle={() => setExpandedClientId(expandedClientId === group.clientId ? null : group.clientId)}
              recId={recByClient[group.clientId]?.id ?? null}
              onPause={onPause}
              onScale={onScale}
              onMarkReviewed={onMarkReviewed}
              directPendingKey={directPendingKey}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ───────────────── Client Campaign Group ───────────────── */
function ClientCampaignGroup({
  clientId,
  clientName,
  campaigns,
  defaultExpanded,
  onToggle,
  recId,
  onPause,
  onScale,
  onMarkReviewed,
  directPendingKey,
}: {
  clientId: string;
  clientName: string | null;
  campaigns: WinningCampaign[];
  defaultExpanded: boolean;
  onToggle: () => void;
  recId: number | null;
  onPause: (recId: number, c: WinningCampaign) => void;
  onScale: (recId: number, c: WinningCampaign, pct: number) => void;
  onMarkReviewed: (c: WinningCampaign) => void;
  directPendingKey: string | null;
}) {
  const [open, setOpen] = useState(defaultExpanded);
  const wins = campaigns.filter((c) =>
    ["winning", "champion", "strong"].includes((c.performance_bucket || "").toLowerCase()),
  ).length;

  return (
    <Card>
      <button
        onClick={() => {
          setOpen(!open);
          onToggle();
        }}
        className="flex w-full items-center justify-between p-4 hover:bg-muted/40 transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <ChevronRight
            className={cn(
              "size-4 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
          />
          <Building2 className="size-4 text-muted-foreground shrink-0" />
          <Link
            href={`/admin/clients/${clientId}`}
            className="font-semibold text-foreground truncate hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {clientName || clientId.slice(0, 16)}
          </Link>
          <span className="text-xs text-muted-foreground shrink-0">
            {campaigns.length} campaign
          </span>
        </div>
        <div className="flex items-center gap-2">
          {wins > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
              <Trophy className="size-3" /> {wins} winning
            </span>
          )}
        </div>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden border-t"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 p-4">
              {campaigns.map((c) => {
                const meta = BUCKET_META[c.performance_bucket];
                const busyKey = `${directPendingKey?.split("-")[0]}-${directPendingKey?.split("-")[1]}-${c.campaign_id}`;
                return (
                  <CampaignCard
                    key={c.id}
                    c={c}
                    meta={meta}
                    recId={recId}
                    onPause={onPause}
                    onScale={onScale}
                    onMarkReviewed={onMarkReviewed}
                    isBusy={directPendingKey === busyKey}
                  />
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  );
}

/* ───────────────── Campaign Card ───────────────── */
function CampaignCard({
  c,
  meta,
  recId,
  onPause,
  onScale,
  onMarkReviewed,
  isBusy,
}: {
  c: WinningCampaign;
  meta: typeof BUCKET_META[PerformanceBucket];
  recId: number | null;
  onPause: (recId: number, c: WinningCampaign) => void;
  onScale: (recId: number, c: WinningCampaign, p: number) => void;
  onMarkReviewed: (c: WinningCampaign) => void;
  isBusy: boolean;
}) {
  const bucket = (c.performance_bucket || "").toLowerCase();
  const hasConv = c.conversions_total > 0;
  const isWinner = ["winning", "champion", "strong"].includes(bucket);
  const isLoser = bucket === "losing";
  const needsAttention = bucket === "mixed";
  const headlineLink = c.top_final_url ? (
    <a
      href={c.top_final_url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline truncate"
    >
      <ExternalLink className="size-3" /> {c.top_headline || "Top creative"}
    </a>
  ) : null;
  const dnaChips = (c.dna_signature || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 4);

  return (
    <div
      className={cn(
        "rounded-xl border p-4 transition-all hover:shadow-md",
        isWinner
          ? "border-emerald-500/30 bg-gradient-to-br from-emerald-500/5 to-transparent"
          : isLoser
            ? "border-rose-500/30 bg-gradient-to-br from-rose-500/5 to-transparent"
            : needsAttention
              ? "border-amber-500/30 bg-gradient-to-br from-amber-500/5 to-transparent"
              : "border-border bg-card",
      )}
    >
      <div className="flex items-start justify-between mb-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-muted/60 px-2 py-0.5 text-xs font-bold ring-1 ring-border">
          <span>{meta.emoji}</span> {meta.label}
        </span>
        <span className="text-xs text-muted-foreground">
          Signal {fmtPct(c.signal_quality * 100, 0)}
        </span>
      </div>

      <Link
        href={`/admin/clients/${c.client_id}?focus=campaign&campaignId=${c.campaign_id}`}
        className="block"
      >
        <div className="font-semibold text-sm text-foreground truncate hover:underline">
          {c.campaign_name || c.campaign_id}
        </div>
        {c.top_keyword && (
          <div className="text-xs text-muted-foreground truncate">
            🔑 {c.top_keyword}
          </div>
        )}
      </Link>

      <div className="grid grid-cols-3 gap-2 mt-3">
        <div className="rounded-md bg-muted/40 p-2 text-center">
          <div className="text-xs text-muted-foreground">CPA</div>
          <div
            className={cn(
              "text-sm font-bold tabular-nums",
              hasConv ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {hasConv ? fmtCurrencyFull(c.cpa) : "—"}
          </div>
        </div>
        <div className="rounded-md bg-muted/40 p-2 text-center">
          <div className="text-xs text-muted-foreground">CTR</div>
          <div className="text-sm font-bold tabular-nums">{fmtPct(c.ctr * 100)}</div>
        </div>
        <div className="rounded-md bg-muted/40 p-2 text-center">
          <div className="text-xs text-muted-foreground">Conv</div>
          <div
            className={cn(
              "text-sm font-bold tabular-nums",
              hasConv ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground",
            )}
          >
            {fmtNum(c.conversions_total)}
          </div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>👁 {fmtNum(c.impressions_total)}</span>
        <span>🖱 {fmtNum(c.clicks_total)}</span>
        <span>💸 {fmtCurrency(c.spend_total)}</span>
        {c.cpc > 0 && <span>CPC {fmtCurrency(c.cpc)}</span>}
        {c.cvr > 0 && <span>CVR {fmtPct(c.cvr * 100)}</span>}
      </div>

      {dnaChips.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {dnaChips.map((chip, i) => (
            <span
              key={i}
              className="inline-flex items-center gap-1 rounded-md bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300 ring-1 ring-violet-500/20"
            >
              <Sparkles className="size-2.5" /> {chip}
            </span>
          ))}
        </div>
      )}

      {headlineLink && <div className="mt-2 pt-2 border-t border-border/40">{headlineLink}</div>}

      <div className="mt-3 pt-2 border-t flex items-center justify-between">
        <span className="text-[10px] text-muted-foreground">
          Last snap <RelativeTime iso={c.latest_snapshot_at} />
        </span>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1 text-xs"
            onClick={() => onMarkReviewed(c)}
            title="Mark as reviewed"
          >
            <Eye className="size-3" /> Reviewed
          </Button>
          {isWinner && recId && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 text-xs"
              onClick={() => onScale(recId, c, 20)}
            >
              <TrendingUp className="size-3" /> Scale +20%
            </Button>
          )}
          {isLoser && recId && (
            <Button
              size="sm"
              variant="destructive"
              className="h-7 gap-1 text-xs"
              disabled={isBusy}
              onClick={() => onPause(recId, c)}
            >
              {isBusy ? <Loader2 className="size-3 animate-spin" /> : <Pause className="size-3" />}
              Pause
            </Button>
          )}
          {needsAttention && (
            <Button size="sm" variant="ghost" asChild className="h-7 gap-1 text-xs">
              <a
                href={`/admin/clients/${c.client_id}?focus=campaign&campaignId=${c.campaign_id}#performance`}
              >
                <ExternalLink className="size-3" /> Diagnose
              </a>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
   TAB 3: APPLIED HISTORY (last 30 days)
   ════════════════════════════════════════════════════════════════════════════ */

function AppliedHistory({ items }: { items: WinningRecommendation[] }) {
  if (items.length === 0) {
    return (
      <Card>
        <CardContent className="p-12 text-center">
          <Check className="size-12 mx-auto text-muted-foreground/30 mb-3" />
          <p className="text-base font-semibold">Belum ada applied history.</p>
          <p className="text-sm text-muted-foreground mt-1">
            Setelah Boss approve rekomendasi, hasilnya muncul di sini.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((r) => (
        <AppliedHistoryCard key={r.id} rec={r} />
      ))}
    </div>
  );
}

function AppliedHistoryCard({ rec }: { rec: WinningRecommendation }) {
  const topAction = rec.actions[0];
  const lift = topAction ? extractLiftPct(topAction.expected_impact || "") : 0;
  const status = rec.status;
  const appliedAt = rec.applied_at || rec.generated_at;

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-xl border border-border bg-card p-4 hover:shadow-md transition-all"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Link
              href={`/admin/clients/${rec.client_id}`}
              className="font-semibold text-foreground truncate hover:underline"
            >
              {rec.client_name || rec.client_id}
            </Link>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold",
                status === "applied"
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "bg-rose-500/15 text-rose-700 dark:text-rose-300",
              )}
            >
              {status === "applied" ? <Check className="size-3" /> : <X className="size-3" />}
              {status}
            </span>
            {lift > 0 && status === "applied" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                <TrendingUp className="size-3" /> +{lift.toFixed(0)}% expected
              </span>
            )}
          </div>
          {topAction && (
            <div className="mt-1 text-sm text-muted-foreground">
              {humanizeAction(topAction)}
              {rec.action_count > 1 && ` (+${rec.action_count - 1} more)`}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span>
              <Clock className="size-3 inline mr-1" />
              {appliedAt ? <RelativeTime iso={appliedAt} /> : "—"}
            </span>
            <span className="font-mono">id #{rec.id}</span>
          </div>
        </div>
        {status === "applied" && (
          <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" disabled title="Rollback available soon">
            <Undo2 className="size-3" /> Rollback
          </Button>
        )}
      </div>
    </motion.div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
   TAB 4: WINNING PATTERNS LIBRARY
   ════════════════════════════════════════════════════════════════════════════ */

function PatternsLibrary({
  patterns,
  industryFilter,
  setIndustryFilter,
}: {
  patterns: WinningPatternsResponse | null | undefined;
  industryFilter: string;
  setIndustryFilter: (s: string) => void;
}) {
  const list = useMemo(() => {
    let l = patterns?.patterns ?? [];
    if (industryFilter) l = l.filter((p) => p.industry === industryFilter);
    return l;
  }, [patterns, industryFilter]);

  if (!patterns) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          Backend <code>/api/admin/winning-patterns</code> tidak merespons. Tabel{" "}
          <code>google_ads_patterns</code> mungkin masih kosong.
        </CardContent>
      </Card>
    );
  }

  if (list.length === 0) {
    return (
      <Card>
        <CardContent className="p-12 text-center">
          <Library className="size-12 mx-auto text-muted-foreground/30 mb-3" />
          <p className="text-base font-semibold">Pattern library kosong.</p>
          <p className="text-sm text-muted-foreground mt-1">
            Jalankan pattern-analyzer untuk generate winning patterns dari campaign_dna history.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="flex flex-wrap items-center gap-2">
        <Filter className="size-3.5 text-muted-foreground" />
        <button
          onClick={() => setIndustryFilter("")}
          className={cn(
            "rounded-md px-2 py-1 text-xs font-medium transition-colors",
            !industryFilter ? "bg-primary/15 text-primary ring-1 ring-primary/30" : "hover:bg-muted/60",
          )}
        >
          Semua ({patterns.patterns.length})
        </button>
        {patterns.industries.map((ind) => (
          <button
            key={ind.industry}
            onClick={() => setIndustryFilter(ind.industry)}
            className={cn(
              "rounded-md px-2 py-1 text-xs font-medium transition-colors",
              industryFilter === ind.industry
                ? "bg-primary/15 text-primary ring-1 ring-primary/30"
                : "hover:bg-muted/60",
            )}
          >
            {ind.industry} ({ind.count})
          </button>
        ))}
      </div>

      {/* Grid */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {list.map((p) => (
          <PatternCard key={p.id} pattern={p} />
        ))}
      </div>
    </div>
  );
}

function PatternCard({ pattern: p }: { pattern: WinningPattern }) {
  return (
    <div className="rounded-xl border border-violet-500/20 bg-gradient-to-br from-violet-500/5 to-transparent p-4 hover:shadow-md transition-all">
      <div className="flex items-start justify-between mb-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2 py-0.5 text-xs font-bold text-violet-700 dark:text-violet-300 ring-1 ring-violet-500/30">
          <Sparkles className="size-2.5" />
          {p.industry}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
          <Trophy className="size-2.5" /> {fmtPct(p.success_rate * 100, 0)}
        </span>
      </div>

      <div className="font-semibold text-sm leading-tight">
        {p.pattern_label || p.pattern_signature.slice(0, 60)}
      </div>
      {p.pattern_label && (
        <div className="mt-1 text-[10px] font-mono text-muted-foreground truncate">
          {p.pattern_signature.slice(0, 50)}
        </div>
      )}

      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-md bg-muted/40 p-2">
          <div className="text-muted-foreground text-[10px] uppercase tracking-wider">Evidence</div>
          <div className="font-bold tabular-nums">
            {p.evidence_count} <span className="text-muted-foreground font-normal">({p.success_count}✓ / {p.failure_count}✗)</span>
          </div>
        </div>
        <div className="rounded-md bg-muted/40 p-2">
          <div className="text-muted-foreground text-[10px] uppercase tracking-wider">Avg CPA</div>
          <div className="font-bold tabular-nums">{p.avg_cpa > 0 ? fmtCurrencyFull(p.avg_cpa) : "—"}</div>
        </div>
        <div className="rounded-md bg-muted/40 p-2">
          <div className="text-muted-foreground text-[10px] uppercase tracking-wider">CTR</div>
          <div className="font-bold tabular-nums">{fmtPct(p.avg_ctr * 100)}</div>
        </div>
        <div className="rounded-md bg-muted/40 p-2">
          <div className="text-muted-foreground text-[10px] uppercase tracking-wider">Impact</div>
          <div className="font-bold tabular-nums">{p.impact_score ? p.impact_score.toFixed(2) : "—"}</div>
        </div>
      </div>

      <div className="mt-3 pt-3 border-t flex items-center justify-between">
        <div className="text-[10px] text-muted-foreground">
          {p.last_seen_at ? <RelativeTime iso={p.last_seen_at} /> : "—"}
          {p.promoted_to_playbook && (
            <span className="ml-2 inline-flex items-center gap-1 text-violet-700 dark:text-violet-300 font-semibold">
              <Library className="size-2.5" /> Playbook
            </span>
          )}
        </div>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" asChild>
          <Link href={`/admin/clients?industry=${encodeURIComponent(p.industry)}`}>
            <Target className="size-3" /> Apply
          </Link>
        </Button>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
   CONFIRM MODAL
   ════════════════════════════════════════════════════════════════════════════ */

function ConfirmModal({
  action,
  isLoading,
  onCancel,
  onConfirm,
  onPctChange,
}: {
  action: { kind: "pause"; recId: number; campaign: WinningCampaign } | { kind: "scale"; recId: number; campaign: WinningCampaign; pct: number };
  isLoading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  onPctChange: (pct: number) => void;
}) {
  const isPause = action.kind === "pause";
  const modalRef = useModalKeyboard(true, onCancel);
  return (
    <div
      ref={modalRef}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-md rounded-xl border border-border bg-card shadow-2xl">
        <div className="p-5 border-b border-border">
          <h3 className="font-semibold text-lg flex items-center gap-2">
            {isPause ? (
              <>
                <Pause className="size-5 text-rose-500" /> Pause campaign?
              </>
            ) : (
              <>
                <TrendingUp className="size-5 text-emerald-500" /> Scale up budget?
              </>
            )}
          </h3>
        </div>
        <div className="p-5 space-y-4 text-sm">
          <div className="rounded-lg bg-muted/40 border border-border p-3 space-y-1.5">
            <div>
              <span className="text-muted-foreground">Campaign:</span>{" "}
              <span className="font-semibold">
                {action.campaign.campaign_name || action.campaign.campaign_id}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground">Client:</span>{" "}
              {action.campaign.client_name || action.campaign.client_id}
            </div>
            {action.campaign.conversions_total > 0 && (
              <div>
                <span className="text-muted-foreground">CPA saat ini:</span>{" "}
                <span className="font-bold text-rose-600 dark:text-rose-400">
                  {fmtCurrencyFull(action.campaign.cpa)}
                </span>
              </div>
            )}
          </div>
          {!isPause && action.kind === "scale" && (
            <div>
              <label className="text-xs text-muted-foreground">Kenaikan budget (%)</label>
              <div className="flex gap-2 mt-1.5">
                {[10, 20, 30, 50].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => onPctChange(p)}
                    className={cn(
                      "flex-1 h-10 rounded-md border text-sm font-semibold transition-all",
                      action.kind === "scale" && action.pct === p
                        ? "border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : "border-input bg-background hover:bg-muted",
                    )}
                  >
                    +{p}%
                  </button>
                ))}
              </div>
              {action.kind === "scale" && action.campaign.spend_total > 0 && (
                <div className="text-xs text-muted-foreground mt-2">
                  Spending sekarang {fmtCurrency(action.campaign.spend_total)} → +
                  {fmtCurrency((action.campaign.spend_total * action.pct) / 100)}/bln
                </div>
              )}
            </div>
          )}
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
            <div className="flex items-start gap-2">
              <AlertTriangle className="size-4 text-amber-500 mt-0.5 shrink-0" />
              <div>
                {isPause
                  ? "Pause = campaign berhenti tayang. Data historis tetap. Bisa di-resume kapan saja."
                  : "Scale up = keluar uang lebih besar per hari."}
                <div className="mt-1 text-muted-foreground">
                  Klik Confirm → antrian approval di{" "}
                  <Link href="/admin/queues" className="underline">
                    /admin/queues
                  </Link>{" "}
                  → Boss approve → worker eksekusi ke Google Ads.
          </div>
        </div>
      </div>
          </div>
        </div>
        <div className="p-4 border-t border-border flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel} disabled={isLoading}>
            Cancel
          </Button>
          <Button
            variant={isPause ? "destructive" : "default"}
            size="sm"
            onClick={onConfirm}
            disabled={isLoading}
          >
            {isLoading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : isPause ? (
              <Pause className="size-4" />
            ) : (
              <Check className="size-4" />
            )}
            Confirm
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
   HELPERS
   ════════════════════════════════════════════════════════════════════════════ */

function Badge({
  tone,
  icon,
  children,
}: {
  tone: "emerald" | "amber" | "rose" | "violet" | "slate" | "blue";
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  const cls = {
    emerald: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-500/30",
    amber: "bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-500/30",
    rose: "bg-rose-500/15 text-rose-700 dark:text-rose-300 ring-rose-500/30",
    violet: "bg-violet-500/15 text-violet-700 dark:text-violet-300 ring-violet-500/30",
    slate: "bg-slate-500/15 text-slate-700 dark:text-slate-300 ring-slate-500/30",
    blue: "bg-blue-500/15 text-blue-700 dark:text-blue-300 ring-blue-500/30",
  }[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1",
        cls,
      )}
    >
      {icon}
      {children}
    </span>
  );
}

function extractLiftPct(text: string): number {
  const m = String(text || "").match(/([+\-]?\d+(?:\.\d+)?)\s*%/);
  if (!m) return 0;
  return Math.abs(Number(m[1]));
}

function humanizeAction(a: RecommendationAction): string {
  const action = String(a.action || "");
  const prefix = action.split(":")[0];
  const args = action.substring(prefix.length + 1);
  const humanPrefix: Record<string, string> = {
    BID_MODIFIER: "Ubah bid modifier",
    FOCUS_CITIES: "Fokus ke kota",
    FOCUS_KEYWORDS: "Fokus ke keyword",
    BOOST_HOURS: "Tingkatkan bid di jam",
    REDUCE_HOURS: "Kurangi bid di jam",
    MAXIMIZE_CONVERSIONS: "Pakai Maximize Conversions",
    TARGET_COMPETITOR: "Bid keyword competitor",
    TARGET_ROAS: "Targetkan ROAS",
    TARGET_CPA: "Targetkan CPA",
    ADD_NEGATIVE: "Add negative keyword",
  };
  const humanized = humanPrefix[prefix] || prefix.toLowerCase().replace(/_/g, " ");
  const impact = a.expected_impact ? ` → ${a.expected_impact.toLowerCase()}` : "";
  return `${humanized}${args ? `: ${args}` : ""}.${impact}`;
}