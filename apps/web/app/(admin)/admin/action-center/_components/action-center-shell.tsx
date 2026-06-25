"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { AdminBadge, RelativeTime, type AdminBadgeTone } from "@/components/admin";
import {
  AlertTriangle,
  ShieldCheck,
  Zap,
  Clock,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  Activity,
  TrendingUp,
  RefreshCw,
  Sparkles,
  Inbox,
  ArrowRight,
  UserCheck,
  FileText,
  Wifi,
} from "lucide-react";
import type { ActionCenterItem, ActionCenterSummary } from "@/lib/api/types";
import { bulkKeywordAction } from "@/lib/api/admin";

interface Props {
  items: ActionCenterItem[];
  total: number;
  summary: ActionCenterSummary | null;
  timestamp: string | null;
}

const CATEGORY_META: Record<
  string,
  { icon: typeof AlertTriangle; label: string; tone: AdminBadgeTone; gradient: string; ring: string }
> = {
  approval: {
    icon: UserCheck,
    label: "Approval",
    tone: "blue",
    gradient: "from-blue-500/10 via-transparent to-transparent",
    ring: "ring-blue-500/20",
  },
  worker: {
    icon: Activity,
    label: "Worker",
    tone: "rose",
    gradient: "from-rose-500/10 via-transparent to-transparent",
    ring: "ring-rose-500/20",
  },
  credential: {
    icon: KeyRound,
    label: "Credential",
    tone: "rose",
    gradient: "from-rose-500/10 via-transparent to-transparent",
    ring: "ring-rose-500/20",
  },
  data: {
    icon: Clock,
    label: "Data Stale",
    tone: "amber",
    gradient: "from-amber-500/10 via-transparent to-transparent",
    ring: "ring-amber-500/20",
  },
  report: {
    icon: FileText,
    label: "Report",
    tone: "blue",
    gradient: "from-blue-500/10 via-transparent to-transparent",
    ring: "ring-blue-500/20",
  },
  briefing: {
    icon: Wifi,
    label: "Briefing",
    tone: "violet",
    gradient: "from-violet-500/10 via-transparent to-transparent",
    ring: "ring-violet-500/20",
  },
};

const PRIORITY_META: Record<
  string,
  { icon: typeof AlertTriangle; label: string; tone: AdminBadgeTone; dot: string; chip: string }
> = {
  critical: {
    icon: AlertCircle,
    label: "Critical",
    tone: "red",
    dot: "bg-rose-500",
    chip: "bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/40",
  },
  warning: {
    icon: AlertTriangle,
    label: "Today",
    tone: "amber",
    dot: "bg-amber-500",
    chip: "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40",
  },
  info: {
    icon: CheckCircle2,
    label: "Routine",
    tone: "emerald",
    dot: "bg-blue-500",
    chip: "bg-blue-100 text-blue-700 border-blue-300 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/40",
  },
};

export function ActionCenterShell({ items, total, summary, timestamp }: Props) {
  const router = useRouter();
  const [filter, setFilter] = useState<"all" | "critical" | "warning" | "info">("all");
  const [bulkApproving, setBulkApproving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const criticalCount = useMemo(() => items.filter((i) => i.priority === "critical").length, [items]);
  const warningCount = useMemo(() => items.filter((i) => i.priority === "warning").length, [items]);
  const infoCount = useMemo(() => items.filter((i) => i.priority === "info").length, [items]);

  const filtered = useMemo(() => {
    if (filter === "all") return items;
    return items.filter((i) => i.priority === filter);
  }, [items, filter]);

  const allClear = total === 0;
  const healthColor = criticalCount > 0 ? "rose" : warningCount > 0 ? "amber" : "emerald";
  const healthText =
    criticalCount > 0
      ? `${criticalCount} urgent`
      : warningCount > 0
        ? `${warningCount} today`
        : "All clear";

  const handleBulkApprove = async () => {
    setBulkApproving(true);
    try {
      const res = await fetch("/api/admin/queues/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", risk_level: "LOW" }),
      });
      if (res.ok) {
        router.refresh();
      }
    } catch (e) {
      console.error("[action-center] bulk approve failed:", e);
    } finally {
      setBulkApproving(false);
    }
  };

  const handleRefresh = () => {
    setRefreshing(true);
    router.refresh();
    setTimeout(() => setRefreshing(false), 1000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Inbox className="size-3.5" />
            <span>Command Center</span>
            <span className="text-border">/</span>
            <span>Action Center</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Action Center
            {!allClear && (
              <span className="ml-3 inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-sm font-semibold text-rose-700 dark:text-rose-300">
                <span className="relative flex size-2">
                  {criticalCount > 0 && (
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-rose-400 opacity-75" />
                  )}
                  <span className={cn("relative inline-flex size-2 rounded-full", criticalCount > 0 ? "bg-rose-500" : "bg-amber-500")} />
                </span>
                {healthText}
              </span>
            )}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {allClear
              ? "Sistem sehat, tidak ada item yang butuh tindakan ✨"
              : `${total} item perlu perhatian — mulai dari critical di atas`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {timestamp && (
            <span className="text-xs text-muted-foreground">
              Updated <RelativeTime iso={timestamp} />
            </span>
          )}
          <Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing}>
            <RefreshCw className={cn("mr-1 size-3.5", refreshing && "animate-spin")} />
            Refresh
          </Button>
        </div>
      </div>

      {allClear && summary && (
        <Card className="border-emerald-500/30 bg-gradient-to-br from-emerald-500/5 via-transparent to-transparent">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <div className="flex size-16 items-center justify-center rounded-full bg-emerald-500/10 ring-4 ring-emerald-500/10">
              <ShieldCheck className="size-8 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Semua sistem sehat</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Tidak ada stale approval, worker error, credential issue, atau stale data.
                <br />
                Pekerjaan AI OpenClaw tetap berjalan otomatis di background.
              </p>
            </div>
            <div className="mt-2 flex flex-wrap justify-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="size-3" /> Approvals OK
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="size-3" /> Workers OK
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="size-3" /> Credentials OK
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="size-3" /> Data Fresh
              </span>
            </div>
          </CardContent>
        </Card>
      )}

      <WorkflowGuide
        title="Cara pakai Action Center"
        steps={[
          {
            emoji: "1",
            title: "Cek badge status di header",
            description: "Red = ada critical. Amber = ada today. Hijau = all clear.",
          },
          {
            emoji: "2",
            title: "Mulai dari section Critical",
            description: "Klik tombol approve / fix / sync / diagnose — aktif langsung di card.",
          },
          {
            emoji: "3",
            title: "Refresh untuk update data",
            description: "Data terbaru dari DB. Tidak ada auto-polling — klik refresh manual.",
          },
          {
            emoji: "4",
            title: "Bulk Approve untuk cleanup cepat",
            description: "Hanya low-risk items (approval queue). MEDIUM/HIGH wajib manual per-item.",
          },
        ]}
        tips={[
          "Action Center = sudut pandang Boss. Semua alert sistem diagregasi per priority.",
          "Wajar kalau item critical bertambah sore-malam (cron jalan, worker gagal).",
          "Kalau worker error > 3 hari, langsung ke /admin/workers untuk restart manual.",
        ]}
      />

      {summary && !allClear && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <SummaryCard icon={UserCheck} label="Stale Approvals" value={summary.stale_approvals} variant={summary.stale_approvals > 0 ? "warning" : "ok"} />
          <SummaryCard icon={AlertCircle} label="Worker Errors" value={summary.worker_errors} variant={summary.worker_errors > 0 ? "critical" : "ok"} />
          <SummaryCard icon={KeyRound} label="Credential Issues" value={summary.credential_failures} variant={summary.credential_failures > 0 ? "critical" : "ok"} />
          <SummaryCard icon={Clock} label="Stale Clients" value={summary.stale_clients} variant={summary.stale_clients > 0 ? "warning" : "ok"} />
          <SummaryCard icon={TrendingUp} label="Stale Workers" value={summary.stale_workers} variant={summary.stale_workers > 0 ? "warning" : "ok"} />
          <SummaryCard icon={FileText} label="Pending Reports" value={summary.pending_reports} variant={summary.pending_reports > 0 ? "info" : "ok"} />
        </div>
      )}

      {summary &&
        summary.stale_approvals > 0 &&
        summary.stale_approvals <= 50 && (
          <Card className="border-emerald-500/20 bg-gradient-to-r from-emerald-500/5 to-transparent">
            <CardContent className="flex items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-3">
                <div className="flex size-9 items-center justify-center rounded-lg bg-emerald-500/10">
                  <Zap className="size-5 text-emerald-600 dark:text-emerald-400" />
                </div>
                <div>
                  <p className="text-sm font-medium">Bulk Approve Low-Risk</p>
                  <p className="text-xs text-muted-foreground">
                    Approve semua item LOW risk sekaligus ({summary.stale_approvals} pending)
                  </p>
                </div>
              </div>
              <Button onClick={handleBulkApprove} disabled={bulkApproving} size="sm">
                {bulkApproving ? "Processing..." : "Approve All Low Risk"}
              </Button>
            </CardContent>
          </Card>
        )}

      {!allClear && (
        <div className="flex items-center gap-1 border-b">
          {(["all", "critical", "warning", "info"] as const).map((p) => {
            const count = p === "all" ? total : p === "critical" ? criticalCount : p === "warning" ? warningCount : infoCount;
            const meta = PRIORITY_META[p];
            const Icon = p === "all" ? Inbox : meta.icon;
            const isActive = filter === p;
            return (
              <button
                key={p}
                onClick={() => setFilter(p)}
                disabled={count === 0 && p !== "all"}
                className={cn(
                  "flex items-center gap-1.5 border-b-2 px-4 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "border-blue-500 text-blue-700 dark:text-blue-400"
                    : count === 0
                      ? "border-transparent text-muted-foreground/40"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" />
                <span>{p === "all" ? "All" : meta.label}</span>
                {count > 0 && (
                  <span
                    className={cn(
                      "inline-flex min-w-5 rounded-full px-1.5 text-xs font-bold",
                      p === "all"
                        ? "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
                        : meta.chip,
                    )}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="space-y-3">
        {filtered.map((item) => (
          <ActionItem key={item.id} item={item} />
        ))}
      </div>

      {!allClear && filtered.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center">
            <Inbox className="size-10 text-muted-foreground/40" />
            <p className="text-sm text-muted-foreground">Tidak ada item untuk filter ini</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function SummaryCard({
  icon: Icon,
  label,
  value,
  variant,
}: {
  icon: typeof AlertTriangle;
  label: string;
  value: number;
  variant: "critical" | "warning" | "info" | "ok";
}) {
  const cardStyle: Record<string, { border: string; bg: string; text: string; iconBg: string; iconColor: string }> = {
    critical: {
      border: "border-rose-500/30",
      bg: "bg-gradient-to-br from-rose-500/5 via-transparent to-transparent",
      text: "text-rose-700 dark:text-rose-300",
      iconBg: "bg-rose-500/10",
      iconColor: "text-rose-600 dark:text-rose-400",
    },
    warning: {
      border: "border-amber-500/30",
      bg: "bg-gradient-to-br from-amber-500/5 via-transparent to-transparent",
      text: "text-amber-700 dark:text-amber-300",
      iconBg: "bg-amber-500/10",
      iconColor: "text-amber-600 dark:text-amber-400",
    },
    info: {
      border: "border-blue-500/30",
      bg: "bg-gradient-to-br from-blue-500/5 via-transparent to-transparent",
      text: "text-blue-700 dark:text-blue-300",
      iconBg: "bg-blue-500/10",
      iconColor: "text-blue-600 dark:text-blue-400",
    },
    ok: {
      border: "border-emerald-500/20",
      bg: "bg-gradient-to-br from-emerald-500/5 via-transparent to-transparent",
      text: "text-emerald-700 dark:text-emerald-300",
      iconBg: "bg-emerald-500/10",
      iconColor: "text-emerald-600 dark:text-emerald-400",
    },
  };
  const s = cardStyle[variant];
  return (
    <Card className={cn("group relative overflow-hidden transition-all hover:shadow-md", s.border, s.bg)}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {label}
            </p>
            <p className={cn("mt-1 text-2xl font-bold tabular-nums", s.text)}>
              {value}
            </p>
          </div>
          <div className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", s.iconBg)}>
            <Icon className={cn("size-4", s.iconColor)} />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function ActionItem({ item }: { item: ActionCenterItem }) {
  const cfg = CATEGORY_META[item.category] ?? CATEGORY_META.data;
  const pm = PRIORITY_META[item.priority];
  const Icon = cfg.icon;
  const PIcon = pm.icon;

  return (
    <Card
      className={cn(
        "group relative overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md",
        "border bg-gradient-to-br",
        cfg.gradient,
        item.priority === "critical" && "border-rose-500/30",
        item.priority === "warning" && "border-amber-500/30",
        item.priority === "info" && "border-blue-500/20",
      )}
    >
      <CardContent className="flex items-start gap-4 p-4">
        <div
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-xl",
            item.priority === "critical" && "bg-rose-500/10",
            item.priority === "warning" && "bg-amber-500/10",
            item.priority === "info" && "bg-blue-500/10",
          )}
        >
          <Icon
            className={cn(
              "size-5",
              item.priority === "critical" && "text-rose-600 dark:text-rose-400",
              item.priority === "warning" && "text-amber-600 dark:text-amber-400",
              item.priority === "info" && "text-blue-600 dark:text-blue-400",
            )}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold leading-tight">{item.title}</h3>
            <AdminBadge tone={pm.tone} label={pm.label} />
            <AdminBadge tone={cfg.tone} label={cfg.label} />
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground line-clamp-2">
            {item.description}
          </p>
        </div>

        <a
          href={item.cta_url}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/60 bg-background px-3 py-1.5 text-xs font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
        >
          {item.cta_label}
          <ArrowRight className="size-3" />
        </a>
      </CardContent>
    </Card>
  );
}