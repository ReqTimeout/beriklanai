"use client";

import { useMemo, useState, useCallback } from "react";
import { Fragment } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { BorderBeam } from "@/components/ui/magic/border-beam";
import { NumberTicker } from "@/components/ui/magic/number-ticker";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import {
  AdminBadge,
  type AdminBadgeTone,
  PageHeader,
  RelativeTime,
} from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  Download,
  Filter,
  Lightbulb,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Target,
  Tag,
  Trash2,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { triggerKeywordMiner, bulkKeywordAction } from "@/lib/api/admin";
import type {
  BulkKeywordAction,
  KeywordIntelligenceRow,
  KeywordSummary,
  SeoKeywordRow,
  SeoKeywordSummary,
  ZeroCpcKeywordRow,
  ZeroCpcSummary,
} from "@/lib/api/types";

// =============================================================
// P0-20 — Keyword Miner Admin Shell
// Bahasa campuran Indonesia + English — jelas untuk admin manusia.
// Tiga tab: Riset AI (keyword_intelligence) + SEO Keywords (keywords) + Zero-CPC.
// =============================================================

// ---- Constants ------------------------------------------------------

const CATEGORIES = [
  { value: "discovery", label: "Penemuan Baru", icon: "✨", tone: "emerald" },
  { value: "negative", label: "Negatif (blokir)", icon: "🚫", tone: "red" },
  { value: "match_type_change", label: "Ganti Match Type", icon: "🔄", tone: "amber" },
] as const;

const SOURCES = [
  { value: "search_terms", label: "Search Terms (Ads)" },
  { value: "gsc", label: "Google Search Console" },
  { value: "competitor", label: "Analisa Kompetitor" },
  { value: "longtail", label: "Long-tail Mining" },
] as const;

const PRIORITIES = [
  { value: "critical", label: "Critical", tone: "red" },
  { value: "high", label: "High", tone: "amber" },
  { value: "medium", label: "Medium", tone: "blue" },
  { value: "low", label: "Low", tone: "slate" },
] as const;

const APPROVAL_LABELS: Record<string, { label: string; tone: AdminBadgeTone }> = {
  pending: { label: "Butuh Persetujuan", tone: "amber" },
  approved: { label: "Approved", tone: "emerald" },
  auto_approved: { label: "Auto Approved", tone: "blue" },
  rejected: { label: "Rejected", tone: "red" },
};

const STATUS_LABELS: Record<string, { label: string; tone: AdminBadgeTone }> = {
  pending: { label: "Pending", tone: "slate" },
  applied: { label: "Sudah Diterapkan", tone: "emerald" },
  rejected: { label: "Rejected", tone: "red" },
  failed: { label: "Failed", tone: "red" },
};

// ---- Local component helpers ----------------------------------------

// Thin wrapper around the shared hydration-safe RelativeTime component.
function ClientRelativeTime({ iso }: { iso: string | null | undefined }) {
  return <RelativeTime iso={iso} />;
}

function KpiCard({
  label,
  value,
  hint,
  icon,
  tone,
}: {
  label: string;
  value: string | number | React.ReactNode;
  hint?: string;
  icon: React.ReactNode;
  tone?: "emerald" | "amber" | "red" | "blue" | "purple" | "slate";
}) {
  const ring: Record<string, string> = {
    emerald: "ring-emerald-500/20",
    amber: "ring-amber-500/20",
    red: "ring-red-500/20",
    blue: "ring-blue-500/20",
    purple: "ring-purple-500/20",
    slate: "",
  };
  return (
    <MagicCard className={ring[tone || "slate"] || ""}>
      <CardContent className="p-3">
        <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-muted-foreground">
          {icon}
          {label}
        </div>
        <div className="mt-1 text-2xl font-semibold">{value}</div>
        {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
      </CardContent>
    </MagicCard>
  );
}

function ToneBadge({
  tone,
  className,
  children,
}: {
  tone: AdminBadgeTone;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <AdminBadge label={children} tone={tone} className={className} />
  );
}

function TabsHeader({
  active,
  onChange,
  tabs,
}: {
  active: string;
  onChange: (v: string) => void;
  tabs: { value: string; label: string; icon: React.ReactNode }[];
}) {
  return (
    <div className="flex gap-2 border-b">
      {tabs.map((t) => (
        <button
          key={t.value}
          onClick={() => onChange(t.value)}
          className={`flex items-center gap-1.5 border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
            active === t.value
              ? "border-blue-500 text-blue-700 dark:text-blue-400"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          {t.icon}
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ---- Bulk action bar -------------------------------------------------
// Renders a sticky action bar that becomes visible when one or more rows are selected.
// Each action runs through /api/admin/keywords/bulk-action (POST) and refreshes the page on success.

interface BulkAction {
  key: BulkKeywordAction;
  label: string;
  icon: React.ReactNode;
  variant: "default" | "outline" | "destructive" | "secondary";
  destructive?: boolean;
  confirm?: { title: string; description: string };
}

function BulkActionBar({
  selectedCount,
  actions,
  busy,
  onAction,
  onClear,
  tone = "blue",
  extra,
}: {
  selectedCount: number;
  actions: BulkAction[];
  busy: boolean;
  onAction: (a: BulkKeywordAction) => void;
  onClear: () => void;
  tone?: "blue" | "violet";
  extra?: React.ReactNode;
}) {
  if (selectedCount === 0) return null;
  const ring =
    tone === "violet"
      ? "border-violet-500/40 bg-violet-500/5"
      : "border-blue-500/40 bg-blue-500/5";
  return (
    <div
      className={`sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border ${ring} px-3 py-2 text-sm shadow-sm`}
    >
      <div className="flex items-center gap-2">
        <span className="rounded-full bg-foreground/10 px-2 py-0.5 text-xs font-semibold">
          {selectedCount}
        </span>
        <span className="text-xs text-muted-foreground">selected</span>
        <button
          type="button"
          onClick={onClear}
          className="ml-1 text-muted-foreground hover:text-foreground"
          aria-label="Clear selection"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {actions.map((a) => {
          const btn = (
            <Button
              key={a.key}
              size="sm"
              variant={a.variant}
              disabled={busy}
              onClick={() => onAction(a.key)}
              className="h-8"
            >
              {a.icon}
              <span className="ml-1">{a.label}</span>
            </Button>
          );
          if (a.confirm) {
            return (
              <ConfirmDialog
                key={a.key}
                trigger={btn}
                title={a.confirm.title}
                description={a.confirm.description}
                confirmLabel={a.label}
                destructive={a.destructive}
                onConfirm={() => onAction(a.key)}
              />
            );
          }
          return btn;
        })}
        {extra}
      </div>
    </div>
  );
}

// ---- Utility helpers ------------------------------------------------

function categoryMeta(category: string) {
  return CATEGORIES.find((c) => c.value === category);
}

function priorityMeta(priority: string) {
  return PRIORITIES.find((p) => p.value === priority);
}

function categoryTone(category: string): "emerald" | "red" | "amber" | "slate" {
  const c = categoryMeta(category);
  return (c?.tone as "emerald" | "red" | "amber" | "slate") || "slate";
}

function priorityTone(priority: string): "red" | "amber" | "blue" | "slate" {
  const p = priorityMeta(priority);
  return (p?.tone as "red" | "amber" | "blue" | "slate") || "slate";
}

function parseEvidence(json: string | null | undefined): Record<string, unknown> | null {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function escapeCsv(v: unknown): string {
  if (v == null) return "";
  const s = String(v);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function rowsToCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  return [headers.join(","), ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(","))].join("\n");
}

function downloadCsv(csv: string, filename: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ---- Main component -------------------------------------------------

interface Props {
  intelligence: KeywordIntelligenceRow[];
  intelligenceSummary: KeywordSummary;
  seoKeywords: SeoKeywordRow[];
  seoSummary: SeoKeywordSummary;
  zeroCpcKeywords: ZeroCpcKeywordRow[];
  zeroCpcSummary: ZeroCpcSummary;
  workers: Array<{
    workerName: string;
    status: string;
    lastRun: string | null;
    lastSuccess: string | null;
    consecutiveFailures: number;
    errorMessage: string | null;
  }>;
  timestamp: string;
  initialClientId: string;
  initialCategory: string;
  initialSource: string;
  initialPriority: string;
  initialStatus: string;
  initialApprovalStatus: string;
}

export function KeywordsShell({
  intelligence,
  intelligenceSummary: intel,
  seoKeywords,
  seoSummary: seo,
  zeroCpcKeywords,
  zeroCpcSummary: zeroCpc,
  workers,
  timestamp,
  initialClientId,
  initialCategory,
  initialSource,
  initialPriority,
  initialStatus,
  initialApprovalStatus,
}: Props) {
  const router = useRouter();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<"intel" | "seo" | "zero-cpc">("intel");
  const [mining, setMining] = useState(false);
  const [mineNotice, setMineNotice] = useState<string | null>(null);
  const [intelSelected, setIntelSelected] = useState<Set<number>>(new Set());
  const [zeroCpcSelected, setZeroCpcSelected] = useState<Set<number>>(new Set());
  const [seoSelected, setSeoSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);

  const toggleExpand = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelect = (set: Set<number>, id: number): Set<number> => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const toggleSelectString = (set: Set<string>, id: string): Set<string> => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const toggleSelectAll = (
    set: Set<number>,
    rows: Array<{ id: number }>
  ): Set<number> => {
    if (set.size === rows.length) return new Set();
    return new Set(rows.map((r) => r.id));
  };

  const runBulk = useCallback(
    async (
      ids: Array<number | string>,
      action: BulkKeywordAction,
      source: "intelligence" | "zero-cpc" | "seo",
      successMsg: string
    ) => {
      if (!ids.length) return;
      setBulkBusy(true);
      setBulkNotice(null);
      try {
        const res = await bulkKeywordAction(ids, action, source);
        if (res?.success) {
          setBulkNotice(
            `${successMsg} (${res.affected}/${res.total} item${res.total === 1 ? "" : "s"})`
          );
          // Clear selection for the affected source
          if (source === "intelligence") setIntelSelected(new Set());
          if (source === "zero-cpc") setZeroCpcSelected(new Set());
          if (source === "seo") setSeoSelected(new Set());
          router.refresh();
        } else {
          setBulkNotice(`Gagal: ${res?.error || "unknown error"}`);
        }
      } catch (err) {
        setBulkNotice(`Gagal: ${err instanceof Error ? err.message : "unknown"}`);
      } finally {
        setBulkBusy(false);
      }
    },
    [router]
  );

  const runIntelBulk = (action: BulkKeywordAction) => {
    const ids = Array.from(intelSelected);
    const labels: Record<string, string> = {
      approve: "Approved",
      reject: "Rejected",
      push_to_strategy: "Pushed to strategy queue",
      mark_seo: "Marked as SEO target",
    };
    runBulk(ids, action, "intelligence", labels[action] || "Done");
  };

  const runZeroCpcBulk = (action: BulkKeywordAction) => {
    const ids = Array.from(zeroCpcSelected);
    const labels: Record<string, string> = {
      apply_zero_cpc: "Marked applied",
      push_to_seo: "Pushed to SEO",
      reject: "Rejected",
    };
    runBulk(ids, action, "zero-cpc", labels[action] || "Done");
  };

  const runSeoBulk = (action: BulkKeywordAction) => {
    const ids = Array.from(seoSelected);
    const labels: Record<string, string> = {
      mark_indexed: "Marked as indexed",
      mark_indexing: "Marked as submitted",
      reject: "Rejected",
    };
    runBulk(ids, action, "seo", labels[action] || "Done");
  };

  const applyFilters = (overrides: Record<string, string> = {}) => {
    const sp = new URLSearchParams();
    const clientId = overrides.client_id ?? initialClientId;
    const category = overrides.category ?? initialCategory;
    const source = overrides.source ?? initialSource;
    const priority = overrides.priority ?? initialPriority;
    const status = overrides.status ?? initialStatus;
    const approval = overrides.approval_status ?? initialApprovalStatus;
    if (clientId) sp.set("client_id", clientId);
    if (category) sp.set("category", category);
    if (source) sp.set("source", source);
    if (priority) sp.set("priority", priority);
    if (status) sp.set("status", status);
    if (approval) sp.set("approval_status", approval);
    const qs = sp.toString();
    router.push(qs ? `/admin/intel/keywords?${qs}` : `/admin/intel/keywords`);
  };

  const clearFilters = () => {
    setExpanded(new Set());
    router.push("/admin/intel/keywords");
  };

  const filterCount = useMemo(
    () =>
      [initialClientId, initialCategory, initialSource, initialPriority, initialStatus, initialApprovalStatus].filter(
        Boolean
      ).length,
    [initialClientId, initialCategory, initialSource, initialPriority, initialStatus, initialApprovalStatus]
  );

  const handleExportIntel = () => {
    if (!intelligence.length) return;
    const csv = rowsToCsv(
      intelligence.map((r) => ({
        id: r.id,
        client_id: r.client_id,
        client_name: r.client_name ?? "",
        keyword: r.keyword_text,
        match_type: r.match_type,
        category: r.category,
        source: r.source,
        priority: r.priority,
        status: r.status,
        approval_status: r.approval_status,
        reason: r.reason ?? "",
        result_score: r.result_score ?? "",
        created_at: r.created_at,
      }))
    );
    downloadCsv(csv, `keyword-intelligence-${new Date().toISOString().slice(0, 10)}.csv`);
  };

  const handleExportSeo = () => {
    if (!seoKeywords.length) return;
    const csv = rowsToCsv(
      seoKeywords.map((r) => ({
        id: r.id,
        client_id: r.client_id,
        client_name: r.client_name ?? "",
        keyword: r.keyword,
        status: r.status,
        url: r.url_publikasi ?? "",
        gsc_position: r.gsc_position ?? "",
        gsc_clicks_30d: r.gsc_clicks_30d ?? 0,
        gsc_impressions_30d: r.gsc_impressions_30d ?? 0,
        gsc_verdict: r.gsc_verdict ?? "",
        backlink_submitted: r.backlink_submitted,
      }))
    );
    downloadCsv(csv, `seo-keywords-${new Date().toISOString().slice(0, 10)}.csv`);
  };

  const handleExportZeroCpc = () => {
    if (!zeroCpcKeywords.length) return;
    const csv = rowsToCsv(
      zeroCpcKeywords.map((r) => ({
        id: r.id,
        client_id: r.client_id,
        client_name: r.client_name ?? "",
        keyword: r.keyword,
        impressions: r.impressions,
        clicks: r.clicks,
        ctr: r.ctr,
        avg_position: r.avg_position,
        min_cpc_estimate: r.min_cpc_estimate ?? "",
        competition_level: r.competition_level,
        status: r.status,
        landing_page_url: r.landing_page_url ?? "",
        discovered_at: r.discovered_at,
        applied_at: r.applied_at ?? "",
      }))
    );
    downloadCsv(csv, `zero-cpc-keywords-${new Date().toISOString().slice(0, 10)}.csv`);
  };

  const handleMineNow = async () => {
    setMining(true);
    setMineNotice(null);
    try {
      const results = await Promise.allSettled([
        triggerKeywordMiner("keyword-intelligence"),
        triggerKeywordMiner("zero-cpc-keyword-miner"),
      ]);
      const messages = results.map((r, i) => {
        const task = i === 0 ? "keyword-intelligence" : "zero-cpc-keyword-miner";
        if (r.status === "fulfilled" && r.value) {
          return `${task}: OK`;
        }
        return `${task}: gagal`;
      });
      setMineNotice(`Mining selesai. ${messages.join(" | ")}. Refresh untuk melihat data baru.`);
    } catch {
      setMineNotice("Mining gagal. Coba lagi atau cek log.");
    } finally {
      setMining(false);
    }
  };

  const totalKeywords = (intelligence?.length ?? 0) + (seoKeywords?.length ?? 0) + (zeroCpcKeywords?.length ?? 0);
  const kwStatus = totalKeywords > 0
    ? `🟢 ${totalKeywords} keywords tracked`
    : `Belum ada keyword tracked`;

  const runRowAction = async (
    id: number | string,
    action: BulkKeywordAction,
    source: "intelligence" | "zero-cpc" | "seo"
  ) => {
    setBulkBusy(true);
    setBulkNotice(null);
    try {
      const res = await bulkKeywordAction([id], action, source);
      if (res?.success) {
        setBulkNotice(`${action}d item #${id}`);
        router.refresh();
      } else {
        setBulkNotice(`Gagal: ${res?.error || "unknown error"}`);
      }
    } catch (err) {
      setBulkNotice(`Gagal: ${err instanceof Error ? err.message : "unknown"}`);
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <BlurFade delay={0} inView>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Tag className="size-3.5" />
            <span>Intelligence</span>
            <span className="text-border">/</span>
            <span>Keywords</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Keyword Tracker
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{kwStatus}</p>
        </div>
      </div>
      </BlurFade>

      {/* WORKER HEALTH BANNER */}
      {(() => {
        const kwWorkers = workers.filter(
          (w) =>
            w.workerName === "keyword-intelligence" ||
            w.workerName === "zero-cpc-keyword-miner"
        );
        if (kwWorkers.length === 0) return null;
        const hasIssue = kwWorkers.some(
          (w) => w.status !== "success" || w.consecutiveFailures > 0
        );
        return (
          <MagicCard className={`relative ${
              hasIssue
                ? "border-amber-500/30 bg-gradient-to-r from-amber-500/5 to-transparent"
                : "border-emerald-500/20 bg-gradient-to-r from-emerald-500/5 to-transparent"
            }`}>
            {hasIssue && <BorderBeam size={80} duration={6} colorFrom="#f59e0b" colorTo="#ef4444" />}
            <CardContent className="flex items-center gap-3 p-3 text-sm">
              <Cpu
                className={`size-4 shrink-0 ${
                  hasIssue ? "text-amber-500" : "text-emerald-500"
                }`}
              />
              <div className="flex-1">
                <span className="font-medium">Miner Health:</span>{" "}
                {kwWorkers.map((w) => (
                  <span key={w.workerName} className="mr-3">
                    <span
                      className={
                        w.status === "success"
                          ? "text-emerald-600"
                          : "text-amber-600"
                      }
                    >
                      {w.workerName}
                    </span>{" "}
                    {w.lastSuccess ? (
                      <span className="text-xs text-muted-foreground">
                        (last: <ClientRelativeTime iso={w.lastSuccess} />)
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        (belum pernah jalan)
                      </span>
                    )}
                    {w.consecutiveFailures > 0 && (
                      <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                        {w.consecutiveFailures}x fail
                      </span>
                    )}
                  </span>
                ))}
              </div>
              <Button
                size="sm"
                variant={mining ? "secondary" : "default"}
                disabled={mining}
                onClick={handleMineNow}
                className="shrink-0"
              >
                {mining ? (
                  <RefreshCw className="mr-1 size-3.5 animate-spin" />
                ) : (
                  <Zap className="mr-1 size-3.5" />
                )}
                {mining ? "Mining..." : "Mine Now"}
              </Button>
            </CardContent>
            {mineNotice && (
              <div className="border-t px-3 py-2 text-xs text-muted-foreground">
                {mineNotice}
              </div>
            )}
          </MagicCard>
        );
      })()}

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara pakai Keyword Tracker"
        steps={[
          {
            emoji: "1",
            title: "Pilih tab: 'Riset AI', 'SEO Keywords', atau 'Zero-CPC'",
            description: "Riset AI = saran dari sistem, perlu approve. SEO = tracking kata kunci published. Zero-CPC = keyword gratis dari Ads.",
          },
          {
            emoji: "2",
            title: "Filter by client/category/source/priority",
            description: "Pakai filter untuk fokus. Misal: filter 'property' + 'high priority' untuk lihat keyword property high-impact.",
          },
          {
            emoji: "3",
            title: "Approve keyword baru (Riset AI tab)",
            description: "Klik 'Approve' untuk terima saran. Keyword akan dipindah ke SEO tracking.",
          },
          {
            emoji: "4",
            title: "Cek posisi Google (SEO Keywords tab)",
            description: "Posisi = ranking di Google. ↑ = naik, ↓ = turun. Monitor trend untuk optimization.",
          },
          {
            emoji: "5",
            title: "Gunakan 'Mine Now' untuk mining manual",
            description: "Klik tombol Mine Now untuk trigger keyword intelligence + zero-CPC miner kapan saja. Tidak perlu nunggu cron.",
          },
        ]}
        tips={[
          "AI riset biasanya auto-generate setiap minggu. Cek tab 'Riset AI' setiap Senin.",
          "Keyword posisi 1-3 = winning. 4-10 = opportunity. 11+ = perlu kerja lebih.",
          "Zero-CPC keywords = traffic gratis dari Ads search terms. Prioritaskan untuk content.",
          "Export CSV untuk analisis lebih dalam di Excel/Google Sheets.",
        ]}
      />

      {/* KPI strip */}
      <BlurFade delay={0.1} inView>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Total AI Research"
          value={<NumberTicker value={intel.intelligence_total} className="text-2xl font-semibold" />}
          hint={`${intelligence.length} tampil saat ini`}
          icon={<Sparkles className="size-3.5" />}
          tone="blue"
        />
        <KpiCard
          label="Butuh Persetujuan"
          value={<NumberTicker value={intel.pending_approval} className="text-2xl font-semibold" />}
          hint={
            intel.high_priority_pending > 0
              ? `${intel.high_priority_pending} prioritas tinggi`
              : "No urgent items"
          }
          icon={
            intel.high_priority_pending > 0 ? (
              <AlertTriangle className="size-3.5" />
            ) : (
              <CheckCircle2 className="size-3.5" />
            )
          }
          tone={intel.high_priority_pending > 0 ? "amber" : "emerald"}
        />
        <KpiCard
          label="Diterapkan (7 hari)"
          value={<NumberTicker value={intel.applied_last_7d} className="text-2xl font-semibold" />}
          hint={
            intel.avg_result_score != null
              ? `Skor hasil rata-rata: ${intel.avg_result_score.toFixed(2)}`
              : "No feedback yet"
          }
          icon={<Target className="size-3.5" />}
          tone="emerald"
        />
        <KpiCard
          label="Total SEO Keywords"
          value={<NumberTicker value={seo.total} className="text-2xl font-semibold" />}
          hint={seo.avg_position ? `Average position: ${seo.avg_position.toFixed(1)}` : "No GSC data yet"}
          icon={<Search className="size-3.5" />}
          tone="purple"
        />
      </div>
      </BlurFade>

      {/* AI Summary */}
      <Card className="border-primary/20 bg-gradient-to-r from-primary/5 to-transparent">
        <CardContent className="p-3 flex items-center gap-3 text-xs">
          <Sparkles className="h-4 w-4 text-primary shrink-0" />
          <span>
            {intel.intelligence_total > 0
              ? `${intel.intelligence_total} keyword suggestions · ${intel.pending_approval} pending approval · ${intel.applied_last_7d} applied (7d)`
              : "No keyword intelligence data yet"}
          </span>
        </CardContent>
      </Card>

      {/* Filter bar */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Filter className="size-4" /> Filter
            {filterCount > 0 && (
              <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
                {filterCount} aktif
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              applyFilters({
                client_id: String(fd.get("client_id") || "").trim(),
                category: String(fd.get("category") || "").trim(),
                source: String(fd.get("source") || "").trim(),
                priority: String(fd.get("priority") || "").trim(),
                status: String(fd.get("status") || "").trim(),
                approval_status: String(fd.get("approval_status") || "").trim(),
              });
            }}
            className="grid gap-3 md:grid-cols-3 lg:grid-cols-6"
          >
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Client ID</label>
              <Input
                name="client_id"
                defaultValue={initialClientId}
                placeholder="client_…"
                className="h-9 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Kategori</label>
              <select
                name="category"
                defaultValue={initialCategory}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Semua</option>
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Sumber</label>
              <select
                name="source"
                defaultValue={initialSource}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Semua</option>
                {SOURCES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Prioritas</label>
              <select
                name="priority"
                defaultValue={initialPriority}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Semua</option>
                {PRIORITIES.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Status</label>
              <select
                name="status"
                defaultValue={initialStatus}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Semua</option>
                <option value="pending">Pending</option>
                <option value="applied">Sudah Diterapkan</option>
                <option value="rejected">Rejected</option>
                <option value="failed">Failed</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Persetujuan</label>
              <select
                name="approval_status"
                defaultValue={initialApprovalStatus}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Semua</option>
                <option value="pending">Butuh</option>
                <option value="approved">Approved</option>
                <option value="auto_approved">Otomatis</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
            <div className="flex items-end gap-2 md:col-span-2 lg:col-span-6">
              <Button type="submit" size="sm" className="h-9">
                Terapkan Filter
              </Button>
              <Button type="button" variant="outline" size="sm" className="h-9" onClick={clearFilters}>
                Reset
              </Button>
              <div className="ml-auto flex gap-2">
                {activeTab === "intel" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9"
                    onClick={handleExportIntel}
                    disabled={!intelligence.length}
                  >
                    <Download className="mr-1 size-4" /> Export CSV
                  </Button>
                )}
                {activeTab === "seo" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9"
                    onClick={handleExportSeo}
                    disabled={!seoKeywords.length}
                  >
                    <Download className="mr-1 size-4" /> Export CSV
                  </Button>
                )}
                {activeTab === "zero-cpc" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9"
                    onClick={handleExportZeroCpc}
                    disabled={!zeroCpcKeywords.length}
                  >
                    <Download className="mr-1 size-4" /> Export CSV
                  </Button>
                )}
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Tabs header */}
      <TabsHeader
        active={activeTab}
        onChange={(v) => setActiveTab(v as "intel" | "seo" | "zero-cpc")}
        tabs={[
          { value: "intel", label: `Riset AI (${intel.intelligence_total})`, icon: <Sparkles className="size-4" /> },
          { value: "seo", label: `SEO Keywords (${seo.total})`, icon: <Search className="size-4" /> },
          { value: "zero-cpc", label: `Zero-CPC (${zeroCpc.total})`, icon: <Zap className="size-4" /> },
        ]}
      />

      {activeTab === "intel" && (
        <div className="space-y-4">
          {/* Pending action banner */}
          {intel.pending_approval > 0 && (
            <Card className="border-warning/20 bg-warning/5/40 dark:bg-warning/20">
              <CardContent className="flex items-start gap-3 p-4 text-sm">
                <Clock className="mt-0.5 size-4 shrink-0 text-warning" />
                <div className="flex-1">
                  <strong>{intel.pending_approval} saran menunggu persetujuan Anda.</strong>
                  {intel.high_priority_pending > 0 && (
                    <span className="ml-2 rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive dark:bg-destructive/40 dark:text-destructive/80">
                      {intel.high_priority_pending} prioritas tinggi
                    </span>
                  )}
                  {intel.oldest_pending_days != null && intel.oldest_pending_days > 7 && (
                    <span className="ml-2 rounded bg-warning/10 px-1.5 py-0.5 text-xs font-medium text-warning dark:bg-warning/40 dark:text-warning/80">
                      Paling lama {intel.oldest_pending_days} hari
                    </span>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">
                    Centang baris di bawah, lalu klik <strong>Approve</strong> atau <strong>Push to Strategy</strong> untuk memproses sekaligus.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Category breakdown chips */}
          {intel.intelligence_by_category.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <span className="self-center text-xs text-muted-foreground">Kategori:</span>
              {intel.intelligence_by_category.map((c) => {
                const meta = categoryMeta(c.category);
                return (
                  <button
                    key={c.category}
                    onClick={() => applyFilters({ category: c.category })}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors hover:bg-muted ${
                      initialCategory === c.category
                        ? "border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40"
                        : ""
                    }`}
                  >
                    {meta?.icon} {meta?.label || c.category} · {c.total}
                  </button>
                );
              })}
            </div>
          )}

          {/* Per-client quick chips */}
          {intel.intelligence_by_client.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <span className="self-center text-xs text-muted-foreground">Client:</span>
              {intel.intelligence_by_client.slice(0, 8).map((c) => (
                <button
                  key={c.client_id}
                  onClick={() => applyFilters({ client_id: c.client_id })}
                  className={`rounded-full border px-3 py-1 text-xs transition-colors hover:bg-muted ${
                    initialClientId === c.client_id
                      ? "border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40"
                      : ""
                  }`}
                >
                  {c.client_name || c.client_id} · {c.total}
                </button>
              ))}
            </div>
          )}

          {/* Bulk action bar — visible when rows are selected */}
          <BulkActionBar
            selectedCount={intelSelected.size}
            busy={bulkBusy}
            tone="blue"
            onClear={() => setIntelSelected(new Set())}
            onAction={runIntelBulk}
            actions={[
              {
                key: "approve",
                label: "Approve Selected",
                icon: <Check className="size-3.5" />,
                variant: "default",
              },
              {
                key: "push_to_strategy",
                label: "Push to Strategy Queue",
                icon: <Send className="size-3.5" />,
                variant: "secondary",
                confirm: {
                  title: `Push ${intelSelected.size} keyword(s) to Strategy Queue?`,
                  description: "Akan dibuat action baru di strategy_action_queue dengan status 'proposed/pending'. Worker Ads-Patrol akan memproses dalam 15 menit.",
                },
              },
              {
                key: "mark_seo",
                label: "Mark as SEO Target",
                icon: <Search className="size-3.5" />,
                variant: "outline",
                confirm: {
                  title: `Tandai ${intelSelected.size} keyword sebagai target SEO?`,
                  description: "Keyword akan di-insert ke tabel `keywords` agar seo-writer bisa menulis artikel untuk keyword ini.",
                },
              },
              {
                key: "reject",
                label: "Reject Selected",
                icon: <Trash2 className="size-3.5" />,
                variant: "destructive",
                destructive: true,
                confirm: {
                  title: `Reject ${intelSelected.size} keyword?`,
                  description: "Status akan diubah menjadi 'rejected'. Tindakan ini tidak bisa di-undo via UI ini (harus manual DB).",
                },
              },
            ]}
          />

          {bulkNotice && (
            <div className="rounded-md border border-blue-500/30 bg-blue-500/5 px-3 py-2 text-xs text-blue-700 dark:text-blue-300">
              {bulkNotice}
            </div>
          )}

          {/* Main table */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Daftar Riset AI</CardTitle>
            </CardHeader>
            <CardContent>
              {intelligence.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted-foreground">
                  <Sparkles className="mx-auto mb-2 size-8 opacity-30" />
                  No data for the current filter. Try resetting the filter or check the
                  apakah ada saran baru dari AI.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs font-medium text-muted-foreground">
                        <th className="w-8 px-2 py-2">
                          <input
                            type="checkbox"
                            aria-label="Select all rows"
                            checked={intelSelected.size === intelligence.length && intelligence.length > 0}
                            onChange={() => setIntelSelected(toggleSelectAll(intelSelected, intelligence))}
                            className="size-3.5 cursor-pointer accent-blue-600"
                          />
                        </th>
                        <th className="w-8"></th>
                        <th className="px-2 py-2">Kata Kunci</th>
                        <th className="px-2 py-2">Client</th>
                        <th className="px-2 py-2">Kategori</th>
                        <th className="px-2 py-2">Prioritas</th>
                        <th className="px-2 py-2">Status</th>
                        <th className="px-2 py-2 text-right">Aksi</th>
                        <th className="px-2 py-2 text-right">Dibuat</th>
                      </tr>
                    </thead>
                    <tbody>
                      {intelligence.map((row) => {
                        const key = `intel-${row.id}`;
                        const isOpen = expanded.has(key);
                        const evidence = parseEvidence(row.evidence_json);
                        const cat = categoryMeta(row.category);
                        const approval = APPROVAL_LABELS[row.approval_status] || {
                          label: row.approval_status,
                          tone: "slate" as const,
                        };
                        const status = STATUS_LABELS[row.status] || { label: row.status, tone: "slate" as const };
                        const isSelected = intelSelected.has(row.id);
                        const isPending = row.approval_status === "pending";
                        return (
                          <Fragment key={key}>
                            <tr
                              className={`border-b hover:bg-muted/30 ${isSelected ? "bg-blue-500/5" : ""}`}
                            >
                              <td
                                className="px-2 py-2"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  aria-label={`Select row ${row.id}`}
                                  checked={isSelected}
                                  onChange={() => setIntelSelected(toggleSelect(intelSelected, row.id))}
                                  className="size-3.5 cursor-pointer accent-blue-600"
                                />
                              </td>
                              <td
                                className="cursor-pointer px-2 py-2"
                                onClick={() => toggleExpand(key)}
                              >
                                {isOpen ? (
                                  <ChevronDown className="size-3" />
                                ) : (
                                  <ChevronRight className="size-3" />
                                )}
                              </td>
                              <td
                                className="cursor-pointer px-2 py-2"
                                onClick={() => toggleExpand(key)}
                              >
                                <div className="font-medium">{row.keyword_text}</div>
                                <div className="text-xs text-muted-foreground">match: {row.match_type}</div>
                              </td>
                              <td
                                className="cursor-pointer px-2 py-2"
                                onClick={() => toggleExpand(key)}
                              >
                                <div className="text-xs">{row.client_name || row.client_id}</div>
                                {row.client_domain && (
                                  <div className="text-xs text-muted-foreground">{row.client_domain}</div>
                                )}
                              </td>
                              <td
                                className="cursor-pointer px-2 py-2"
                                onClick={() => toggleExpand(key)}
                              >
                                <ToneBadge tone={categoryTone(row.category)}>
                                  {cat?.icon} {cat?.label || row.category}
                                </ToneBadge>
                              </td>
                              <td
                                className="cursor-pointer px-2 py-2"
                                onClick={() => toggleExpand(key)}
                              >
                                <ToneBadge tone={priorityTone(row.priority)}>{row.priority}</ToneBadge>
                              </td>
                              <td
                                className="cursor-pointer px-2 py-2"
                                onClick={() => toggleExpand(key)}
                              >
                                <div className="flex flex-col gap-0.5">
                                  <ToneBadge tone={approval.tone}>{approval.label}</ToneBadge>
                                  <ToneBadge tone={status.tone} className="text-xs">
                                    {status.label}
                                  </ToneBadge>
                                </div>
                              </td>
                              <td className="px-2 py-2">
                                <div
                                  className="flex flex-wrap justify-end gap-1"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {isPending && (
                                    <Button
                                      size="sm"
                                      variant="default"
                                      disabled={bulkBusy}
                                      onClick={() => runRowAction(row.id, "approve", "intelligence")}
                                      className="h-7 px-2 text-xs"
                                    >
                                      <Check className="mr-1 size-3" />
                                      Approve
                                    </Button>
                                  )}
                                  {isPending && (
                                    <ConfirmDialog
                                      trigger={
                                        <Button
                                          size="sm"
                                          variant="destructive"
                                          disabled={bulkBusy}
                                          className="h-7 px-2 text-xs"
                                        >
                                          <X className="mr-1 size-3" />
                                          Reject
                                        </Button>
                                      }
                                      title={`Reject keyword "${row.keyword_text}"?`}
                                      description="Status akan diubah ke 'rejected'."
                                      confirmLabel="Reject"
                                      destructive
                                      onConfirm={() => runRowAction(row.id, "reject", "intelligence")}
                                    />
                                  )}
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => toggleExpand(key)}
                                    className="h-7 px-2 text-xs"
                                  >
                                    {isOpen ? "Hide" : "Reason"}
                                  </Button>
                                </div>
                              </td>
                              <td
                                className="cursor-pointer px-2 py-2 text-right"
                                onClick={() => toggleExpand(key)}
                              >
                                <ClientRelativeTime iso={row.created_at} />
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className="border-b bg-muted/20">
                                <td colSpan={9} className="px-4 py-3 text-xs">
                                  <div className="grid gap-3 md:grid-cols-2">
                                    <div>
                                      <div className="mb-1 font-semibold">Alasan saran:</div>
                                      <div className="text-muted-foreground">{row.reason || "(none)"}</div>
                                    </div>
                                    {evidence && (
                                      <div>
                                        <div className="mb-1 font-semibold">Bukti / data:</div>
                                        <div className="overflow-x-auto rounded bg-background p-2 font-mono text-xs text-muted-foreground">
                                          {Object.entries(evidence).map(([k, v]) => (
                                            <div key={k}>
                                              <span className="text-foreground">{k}:</span> {String(v)}
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                    {row.result_feedback && (
                                      <div className="md:col-span-2">
                                        <div className="mb-1 font-semibold">Hasil setelah diterapkan:</div>
                                        <div className="text-muted-foreground">{row.result_feedback}</div>
                                        {row.result_score != null && (
                                          <div className="mt-1 text-xs">
                                            Skor hasil: <strong>{row.result_score.toFixed(2)}</strong>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    <div className="flex flex-wrap gap-2 text-xs text-muted-foreground md:col-span-2">
                                      <span>
                                        Sumber: <strong>{row.source}</strong>
                                      </span>
                                      {row.source_ref && (
                                        <span>
                                          · ref: <code>{row.source_ref}</code>
                                        </span>
                                      )}
                                      {row.campaign_id && (
                                        <span>
                                          · campaign: <code>{row.campaign_id}</code>
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="text-xs text-muted-foreground">
            Showing {intelligence.length} of {intel.intelligence_total} total research · Updated{" "}
            <ClientRelativeTime iso={timestamp} /> · Sumber data: tabel <code>keyword_intelligence</code>.
          </div>
        </div>
      )}

      {activeTab === "seo" && (
        <div className="space-y-4">
          {/* SEO summary cards */}
          <BlurFade delay={0} inView>
          <div className="grid gap-3 md:grid-cols-4">
            <MagicCard>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Total keywords</div>
                <div className="text-2xl font-bold"><NumberTicker value={seo.total} /></div>
              </CardContent>
            </MagicCard>
            <MagicCard>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Indexed Google</div>
                <div className="text-2xl font-bold text-success"><NumberTicker value={seo.indexed} /></div>
                <div className="text-xs text-muted-foreground">belum: {seo.not_indexed}</div>
              </CardContent>
            </MagicCard>
            <MagicCard>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Average position</div>
                <div className="text-2xl font-bold">
                  {seo.avg_position ? <><NumberTicker value={Number(seo.avg_position.toFixed(1))} decimalPlaces={1} /></> : "—"}
                </div>
                <div className="text-xs text-muted-foreground">ranking di Google</div>
              </CardContent>
            </MagicCard>
            <MagicCard>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Klik 30 hari</div>
                <div className="text-2xl font-bold"><NumberTicker value={seo.total_clicks_30d} /></div>
                <div className="text-xs text-muted-foreground">
                  dari <NumberTicker value={seo.total_impressions_30d} /> tayangan
                </div>
              </CardContent>
            </MagicCard>
          </div>
          </BlurFade>

          {/* Per-client SEO chips */}
          {seo.by_client.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <span className="self-center text-xs text-muted-foreground">Client:</span>
              {seo.by_client.slice(0, 8).map((c) => (
                <button
                  key={c.client_id}
                  onClick={() => applyFilters({ client_id: c.client_id })}
                  className={`rounded-full border px-3 py-1 text-xs transition-colors hover:bg-muted ${
                    initialClientId === c.client_id
                      ? "border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40"
                      : ""
                  }`}
                >
                  {c.client_name || c.client_id} · {c.total} kw
                </button>
              ))}
            </div>
          )}

          {/* Bulk action bar — Trigger Indexing / Mark Indexed / Reject */}
          <BulkActionBar
            selectedCount={seoSelected.size}
            busy={bulkBusy}
            tone="blue"
            onClear={() => setSeoSelected(new Set())}
            onAction={runSeoBulk}
            actions={[
              {
                key: "mark_indexing",
                label: "Trigger Indexing",
                icon: <Send className="size-3.5" />,
                variant: "default",
                confirm: {
                  title: `Trigger indexing untuk ${seoSelected.size} keyword?`,
                  description: "Akan menandai gsc_submitted=1 dan last_gsc_check=now. Untuk submit URL ke GSC, jalankan task 'gsc-submit' dari /api/actions/run-task.",
                },
              },
              {
                key: "mark_indexed",
                label: "Mark Indexed",
                icon: <CheckCircle2 className="size-3.5" />,
                variant: "secondary",
                confirm: {
                  title: `Mark ${seoSelected.size} keyword sebagai indexed?`,
                  description: "Akan update gsc_verdict='Indexed' dan last_gsc_check=now. Hanya gunakan kalau Anda sudah cek manual di Google Search Console.",
                },
              },
              {
                key: "reject",
                label: "Reject Selected",
                icon: <Trash2 className="size-3.5" />,
                variant: "destructive",
                destructive: true,
                confirm: {
                  title: `Reject ${seoSelected.size} SEO keyword?`,
                  description: "Status akan diubah menjadi 'rejected'. Tindakan ini tidak bisa di-undo via UI ini.",
                },
              },
            ]}
          />

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">SEO Keywords (GSC tracking)</CardTitle>
            </CardHeader>
            <CardContent>
              {seoKeywords.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted-foreground">
                  <Search className="mx-auto mb-2 size-8 opacity-30" />
                  No SEO data. Keywords will appear here after being published
                  dan di-submit ke Google Search Console.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs font-medium text-muted-foreground">
                        <th className="w-8 px-2 py-2">
                          <input
                            type="checkbox"
                            aria-label="Select all rows"
                            checked={
                              seoSelected.size === seoKeywords.length && seoKeywords.length > 0
                            }
                            onChange={() => {
                              if (seoSelected.size === seoKeywords.length) {
                                setSeoSelected(new Set());
                              } else {
                                setSeoSelected(new Set(seoKeywords.map((r) => r.id)));
                              }
                            }}
                            className="size-3.5 cursor-pointer accent-blue-600"
                          />
                        </th>
                        <th className="px-2 py-2">Kata Kunci</th>
                        <th className="px-2 py-2">Client</th>
                        <th className="px-2 py-2">Status</th>
                        <th className="px-2 py-2 text-right">Posisi</th>
                        <th className="px-2 py-2 text-right">Klik 30h</th>
                        <th className="px-2 py-2 text-right">Tayangan 30h</th>
                        <th className="px-2 py-2 text-right">Aksi</th>
                        <th className="px-2 py-2">Cek terakhir</th>
                      </tr>
                    </thead>
                    <tbody>
                      {seoKeywords.map((row) => {
                        const indexed = row.gsc_verdict && row.gsc_verdict.toLowerCase().includes("indexed") && !row.gsc_verdict.toLowerCase().includes("not indexed");
                        const notIndexed = row.gsc_verdict && row.gsc_verdict.toLowerCase().includes("not indexed");
                        const isSelected = seoSelected.has(row.id);
                        return (
                          <tr
                            key={row.id}
                            className={`border-b hover:bg-muted/30 ${isSelected ? "bg-blue-500/5" : ""}`}
                          >
                            <td className="px-2 py-2">
                              <input
                                type="checkbox"
                                aria-label={`Select row ${row.id}`}
                                checked={isSelected}
                                onChange={() =>
                                  setSeoSelected(toggleSelectString(seoSelected, row.id))
                                }
                                className="size-3.5 cursor-pointer accent-blue-600"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <div className="font-medium">{row.keyword}</div>
                              {row.url_publikasi && (
                                <a
                                  href={row.url_publikasi}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-xs text-blue-600 hover:underline"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {row.url_publikasi}
                                </a>
                              )}
                            </td>
                            <td className="px-2 py-2 text-xs">{row.client_name || row.client_id}</td>
                            <td className="px-2 py-2">
                              {indexed && (
                                <ToneBadge tone="emerald">
                                  <CheckCircle2 className="mr-1 inline size-3" /> Indexed
                                </ToneBadge>
                              )}
                              {notIndexed && (
                                <ToneBadge tone="red">
                                  <XCircle className="mr-1 inline size-3" /> Not Indexed
                                </ToneBadge>
                              )}
                              {!indexed && !notIndexed && row.gsc_submitted === 1 && (
                                <ToneBadge tone="amber">Pending</ToneBadge>
                              )}
                              {!indexed && !notIndexed && !row.gsc_submitted && (
                                <ToneBadge tone="slate">Belum Submit</ToneBadge>
                              )}
                            </td>
                            <td className="px-2 py-2 text-right">
                              {row.gsc_position != null ? (
                                <span
                                  className={
                                    row.gsc_position <= 10
                                      ? "font-bold text-success"
                                      : row.gsc_position <= 30
                                        ? "font-medium text-warning"
                                        : "text-muted-foreground"
                                  }
                                >
                                  #{row.gsc_position.toFixed(1)}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </td>
                            <td className="px-2 py-2 text-right">
                              {row.gsc_clicks_30d.toLocaleString("id-ID")}
                            </td>
                            <td className="px-2 py-2 text-right text-muted-foreground">
                              {row.gsc_impressions_30d.toLocaleString("id-ID")}
                            </td>
                            <td className="px-2 py-2">
                              <div
                                className="flex flex-wrap justify-end gap-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {!indexed && (
                                  <Button
                                    size="sm"
                                    variant="default"
                                    disabled={bulkBusy}
                                    onClick={() => runRowAction(row.id, "mark_indexing", "seo")}
                                    className="h-7 px-2 text-xs"
                                  >
                                    <Send className="mr-1 size-3" />
                                    Submit
                                  </Button>
                                )}
                                {!indexed && (
                                  <ConfirmDialog
                                    trigger={
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        disabled={bulkBusy}
                                        className="h-7 px-2 text-xs"
                                      >
                                        <CheckCircle2 className="mr-1 size-3" />
                                        Indexed
                                      </Button>
                                    }
                                    title={`Mark "${row.keyword}" as indexed?`}
                                    description="Hanya konfirmasi manual kalau sudah cek di Google Search Console."
                                    confirmLabel="Mark Indexed"
                                    onConfirm={() => runRowAction(row.id, "mark_indexed", "seo")}
                                  />
                                )}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-xs text-muted-foreground">
                              <ClientRelativeTime iso={row.last_gsc_check} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="text-xs text-muted-foreground">
            Showing {seoKeywords.length} of {seo.total} keywords · Updated{" "}
            <ClientRelativeTime iso={timestamp} /> · Sumber data: tabel <code>keywords</code> + sinkron GSC.
          </div>
        </div>
      )}

      {activeTab === "zero-cpc" && (
        <div className="space-y-4">
          {/* Zero-CPC KPI strip */}
          <BlurFade delay={0} inView>
          <div className="grid gap-3 md:grid-cols-4">
            <MagicCard className="relative border-violet-500/20 bg-gradient-to-br from-violet-500/5 via-transparent to-transparent">
              <BorderBeam size={80} duration={6} colorFrom="#8b5cf6" colorTo="#6366f1" />
              <CardContent className="p-4">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Zap className="size-3.5 text-violet-500" />
                  Total Zero-CPC
                </div>
                <div className="mt-1 text-2xl font-bold tabular-nums"><NumberTicker value={zeroCpc.total} /></div>
                <div className="text-xs text-muted-foreground">keyword gratis dari Ads</div>
              </CardContent>
            </MagicCard>
            <MagicCard>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Baru 7 hari</div>
                <div className="mt-1 text-2xl font-bold text-blue-600 tabular-nums"><NumberTicker value={zeroCpc.discovered_last_7d} /></div>
                <div className="text-xs text-muted-foreground">baru ditemukan</div>
              </CardContent>
            </MagicCard>
            <MagicCard>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Sudah Diapply</div>
                <div className="mt-1 text-2xl font-bold text-emerald-600 tabular-nums"><NumberTicker value={zeroCpc.applied_total} /></div>
                <div className="text-xs text-muted-foreground">dari {zeroCpc.total} total</div>
              </CardContent>
            </MagicCard>
            <MagicCard>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Kompetisi</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {zeroCpc.by_competition.map((c) => (
                    <span
                      key={c.competition_level}
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        c.competition_level === "very-low"
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                          : c.competition_level === "low"
                            ? "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300"
                            : "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                      }`}
                    >
                      {c.competition_level}: {c.total}
                    </span>
                  ))}
                </div>
              </CardContent>
            </MagicCard>
          </div>
          </BlurFade>

          {/* Competition filter chips */}
          {zeroCpc.by_competition.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <span className="self-center text-xs text-muted-foreground">Kompetisi:</span>
              {zeroCpc.by_competition.map((c) => (
                <button
                  key={c.competition_level}
                  onClick={() => applyFilters({ status: c.competition_level })}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors hover:bg-muted ${
                    initialStatus === c.competition_level
                      ? "border-violet-500 bg-violet-50 text-violet-700 dark:bg-violet-950/40"
                      : ""
                  }`}
                >
                  {c.competition_level} · {c.total}
                </button>
              ))}
            </div>
          )}

          {/* Per-client chips */}
          {zeroCpc.by_client.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <span className="self-center text-xs text-muted-foreground">Client:</span>
              {zeroCpc.by_client.slice(0, 8).map((c) => (
                <button
                  key={c.client_id}
                  onClick={() => applyFilters({ client_id: c.client_id })}
                  className={`rounded-full border px-3 py-1 text-xs transition-colors hover:bg-muted ${
                    initialClientId === c.client_id
                      ? "border-violet-500 bg-violet-50 text-violet-700 dark:bg-violet-950/40"
                      : ""
                  }`}
                >
                  {c.client_name || c.client_id} · {c.total} kw
                </button>
              ))}
            </div>
          )}

          {/* Bulk action bar — Apply / Push to SEO / Reject */}
          <BulkActionBar
            selectedCount={zeroCpcSelected.size}
            busy={bulkBusy}
            tone="violet"
            onClear={() => setZeroCpcSelected(new Set())}
            onAction={runZeroCpcBulk}
            actions={[
              {
                key: "apply_zero_cpc",
                label: "Approve to Apply",
                icon: <Check className="size-3.5" />,
                variant: "default",
                confirm: {
                  title: `Apply ${zeroCpcSelected.size} zero-CPC keyword?`,
                  description: "Status akan diubah ke 'applied' dan applied_at=now. Worker winning-engine akan memproses untuk apply ke Ads.",
                },
              },
              {
                key: "push_to_seo",
                label: "Push to SEO Articles",
                icon: <Search className="size-3.5" />,
                variant: "secondary",
                confirm: {
                  title: `Push ${zeroCpcSelected.size} keyword ke SEO?`,
                  description: "Keyword akan di-insert ke tabel `keywords` agar seo-writer bisa membuat artikel. Status zero-cpc juga akan di-mark applied.",
                },
              },
              {
                key: "reject",
                label: "Reject Selected",
                icon: <Trash2 className="size-3.5" />,
                variant: "destructive",
                destructive: true,
                confirm: {
                  title: `Reject ${zeroCpcSelected.size} zero-CPC keyword?`,
                  description: "Status akan diubah ke 'rejected'. Tindakan ini tidak bisa di-undo via UI ini.",
                },
              },
            ]}
          />

          {/* Zero-CPC Keywords Table */}
          <Card className="border-violet-500/20">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Zap className="size-4 text-violet-500" />
                Zero-CPC Keywords
              </CardTitle>
            </CardHeader>
            <CardContent>
              {zeroCpcKeywords.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted-foreground">
                  <Zap className="mx-auto mb-2 size-8 opacity-30" />
                  Belum ada zero-CPC keywords. Klik &quot;Mine Now&quot; atau tunggu cron jalan otomatis.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs font-medium text-muted-foreground">
                        <th className="w-8 px-2 py-2">
                          <input
                            type="checkbox"
                            aria-label="Select all rows"
                            checked={
                              zeroCpcSelected.size === zeroCpcKeywords.length &&
                              zeroCpcKeywords.length > 0
                            }
                            onChange={() => {
                              if (
                                zeroCpcSelected.size === zeroCpcKeywords.length
                              ) {
                                setZeroCpcSelected(new Set());
                              } else {
                                setZeroCpcSelected(
                                  new Set(zeroCpcKeywords.map((r) => r.id))
                                );
                              }
                            }}
                            className="size-3.5 cursor-pointer accent-violet-600"
                          />
                        </th>
                        <th className="px-2 py-2">Kata Kunci</th>
                        <th className="px-2 py-2">Client</th>
                        <th className="px-2 py-2">Kompetisi</th>
                        <th className="px-2 py-2 text-right">Impressions</th>
                        <th className="px-2 py-2 text-right">CTR</th>
                        <th className="px-2 py-2 text-right">Posisi</th>
                        <th className="px-2 py-2">Status</th>
                        <th className="px-2 py-2 text-right">Aksi</th>
                        <th className="px-2 py-2 text-right">Ditemukan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {zeroCpcKeywords.map((row) => {
                        const isSelected = zeroCpcSelected.has(row.id);
                        const isPending = row.status === "discovered";
                        return (
                          <tr
                            key={row.id}
                            className={`border-b hover:bg-muted/30 ${isSelected ? "bg-violet-500/5" : ""}`}
                          >
                            <td className="px-2 py-2">
                              <input
                                type="checkbox"
                                aria-label={`Select row ${row.id}`}
                                checked={isSelected}
                                onChange={() =>
                                  setZeroCpcSelected(
                                    toggleSelect(zeroCpcSelected, row.id)
                                  )
                                }
                                className="size-3.5 cursor-pointer accent-violet-600"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <div className="font-medium">{row.keyword}</div>
                              {row.landing_page_url && (
                                <a
                                  href={row.landing_page_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-xs text-blue-600 hover:underline"
                                >
                                  landing page ↗
                                </a>
                              )}
                            </td>
                            <td className="px-2 py-2 text-xs">
                              {row.client_name || row.client_id}
                            </td>
                            <td className="px-2 py-2">
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                  row.competition_level === "very-low"
                                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                                    : row.competition_level === "low"
                                      ? "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300"
                                      : "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                                }`}
                              >
                                {row.competition_level}
                              </span>
                            </td>
                            <td className="px-2 py-2 text-right tabular-nums">
                              {row.impressions.toLocaleString("id-ID")}
                            </td>
                            <td className="px-2 py-2 text-right tabular-nums">
                              {row.ctr != null ? `${(row.ctr * 100).toFixed(1)}%` : "—"}
                            </td>
                            <td className="px-2 py-2 text-right tabular-nums">
                              {row.avg_position != null ? `#${row.avg_position.toFixed(1)}` : "—"}
                            </td>
                            <td className="px-2 py-2">
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                  row.status === "applied"
                                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                                    : row.status === "rejected"
                                      ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                                      : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                }`}
                              >
                                {row.status}
                              </span>
                            </td>
                            <td className="px-2 py-2">
                              <div
                                className="flex flex-wrap justify-end gap-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {isPending && (
                                  <Button
                                    size="sm"
                                    variant="default"
                                    disabled={bulkBusy}
                                    onClick={() =>
                                      runRowAction(row.id, "apply_zero_cpc", "zero-cpc")
                                    }
                                    className="h-7 px-2 text-xs"
                                  >
                                    <Check className="mr-1 size-3" />
                                    Apply
                                  </Button>
                                )}
                                {isPending && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={bulkBusy}
                                    onClick={() =>
                                      runRowAction(row.id, "push_to_seo", "zero-cpc")
                                    }
                                    className="h-7 px-2 text-xs"
                                  >
                                    <Search className="mr-1 size-3" />
                                    SEO
                                  </Button>
                                )}
                                {isPending && (
                                  <ConfirmDialog
                                    trigger={
                                      <Button
                                        size="sm"
                                        variant="destructive"
                                        disabled={bulkBusy}
                                        className="h-7 px-2 text-xs"
                                      >
                                        <X className="mr-1 size-3" />
                                        Reject
                                      </Button>
                                    }
                                    title={`Reject zero-CPC "${row.keyword}"?`}
                                    description="Status akan diubah ke 'rejected'."
                                    confirmLabel="Reject"
                                    destructive
                                    onConfirm={() => runRowAction(row.id, "reject", "zero-cpc")}
                                  />
                                )}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-right">
                              <ClientRelativeTime iso={row.discovered_at} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="text-xs text-muted-foreground">
            Showing {zeroCpcKeywords.length} of {zeroCpc.total} zero-CPC keywords · Updated{" "}
            <ClientRelativeTime iso={timestamp} /> · Sumber data: tabel <code>zero_cpc_keywords</code>.
          </div>
        </div>
      )}
    </div>
  );
}
