"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { HeroKpi } from "@/components/admin/hero-kpi";
import { AdminBadge } from "@/components/admin/admin-badge";
import { PageHeader, RelativeTime } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { StatCard } from "@/components/layout/stat-card";
import { cn } from "@/lib/utils";
import {
  Activity,
  CalendarClock,
  Cpu,
  Database,
  HardDrive,
  HeartPulse,
  PlugZap,
  Power,
  RefreshCw,
  Settings,
  Shield,
  Zap,
  Server,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  PauseCircle,
  HelpCircle,
  Timer,
  ChevronDown,
  ChevronRight,
  Eye,
} from "lucide-react";
import type {
  WorkerItem,
  WorkersAggregate,
  WorkerCategory,
  ScheduleEntry,
  SchedulesSummary,
  HealthSummaryResponse,
  CronLinuxResponse,
} from "@/lib/api/types";
import { categorizeWorker } from "@/lib/api/admin";

interface OpsShellProps {
  workers: WorkerItem[];
  aggregate: WorkersAggregate;
  schedules: ScheduleEntry[];
  scheduleSummary: SchedulesSummary | null;
  health: HealthSummaryResponse | null;
  linuxCrons: string[];
  healthScore: number | null;
  openAlerts: number;
  credentialChecks: { platform: string; is_valid: number; response_ms: number; error_message: string | null; checked_at: string }[];
}

type Tab = "workers" | "schedules" | "crons" | "system";

const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: "workers", label: "Workers", icon: <Cpu className="h-3.5 w-3.5" /> },
  { key: "schedules", label: "Schedules", icon: <CalendarClock className="h-3.5 w-3.5" /> },
  { key: "crons", label: "Crons", icon: <Clock className="h-3.5 w-3.5" /> },
  { key: "system", label: "System", icon: <Server className="h-3.5 w-3.5" /> },
];

const CAT_META: Record<string, { label: string; tone: "emerald" | "amber" | "rose" | "slate"; emoji: string }> = {
  SILENT_FAIL: { label: "Silent Fail", tone: "rose", emoji: "🔴" },
  WARNING: { label: "Warning", tone: "amber", emoji: "🟡" },
  STALE: { label: "Stale", tone: "amber", emoji: "⏳" },
  NEVER_RUN: { label: "Never Run", tone: "slate", emoji: "⚪" },
  HEALTHY: { label: "Healthy", tone: "emerald", emoji: "🟢" },
  DISABLED: { label: "Disabled", tone: "slate", emoji: "💤" },
};

const CATEGORY_ORDER: WorkerCategory[] = ["SILENT_FAIL", "WARNING", "STALE", "NEVER_RUN", "HEALTHY", "DISABLED"];

function humanizeCron(expr: string): string {
  const parts = expr.trim().split(/\s+/);
  if (parts.length < 5) return expr;
  const [min, hour, , , dow] = parts;

  const dowMap: Record<string, string> = {
    "0": "Sun", "1": "Mon", "2": "Tue", "3": "Wed",
    "4": "Thu", "5": "Fri", "6": "Sat", "7": "Sun",
  };

  if (min === "*" && hour === "*") return "Every minute";
  if (min.startsWith("*/") && hour === "*") return `Every ${min.slice(2)} minutes`;
  if (min === "0" && hour === "*") return "Every hour";
  if (min === "0" && hour.startsWith("*/")) return `Every ${hour.slice(2)} hours`;
  if (min.startsWith("*/") && hour.startsWith("*/")) return `Every ${hour.slice(2)}h, ${min.slice(2)}m`;
  if (min === "0" && hour !== "*") return `Daily at ${hour}:00`;
  if (min !== "*" && hour !== "*") {
    const dowText = dow && dow !== "*" ? ` (${(dowMap[dow] || dow)})` : "";
    return `At ${hour}:${min.padStart(2, "0")}${dowText}`;
  }
  if (min.startsWith("*/")) return `Every ${min.slice(2)} minutes`;
  return expr;
}

function healthTone(score: number): "ok" | "warn" | "bad" {
  if (score >= 75) return "ok";
  if (score >= 40) return "warn";
  return "bad";
}

export function OpsDashboardShell({
  workers,
  aggregate,
  schedules,
  scheduleSummary,
  health,
  linuxCrons,
  healthScore,
  openAlerts,
  credentialChecks,
}: OpsShellProps) {
  const [tab, setTab] = useState<Tab>("workers");
  const [healthyCollapsed, setHealthyCollapsed] = useState(true);

  const workerByCategory = useMemo(() => {
    const m: Record<string, WorkerItem[]> = {};
    for (const w of workers) {
      const cat = categorizeWorker(w);
      if (!m[cat]) m[cat] = [];
      m[cat].push(w);
    }
    return m;
  }, [workers]);

  const sortedSchedules = useMemo(() => {
    return [...schedules].sort((a, b) => {
      if (a.group === b.group) return a.name.localeCompare(b.name);
      return a.group.localeCompare(b.group);
    });
  }, [schedules]);

  const overallHealth = healthScore ?? health?.overall_health ?? 0;
  const hTone = healthTone(overallHealth);
  const needsAttentionCount = aggregate.warning + aggregate.silentFail + aggregate.stale + aggregate.neverRun;

  const invalidCredentials = credentialChecks.filter((c) => !c.is_valid);

  const coreServices = [
    { name: "agency-os", label: "Backend API", icon: Server },
    { name: "agency-web", label: "Frontend Web", icon: Activity },
    { name: "agency-os-watchdog", label: "Watchdog", icon: Shield },
    { name: "agency-telegram-ads", label: "Telegram Bot", icon: Zap },
  ];

  const opsStatus = aggregate.silentFail > 0
    ? `🔴 ${aggregate.silentFail} silent-fail worker · butuh fix`
    : aggregate.warning > 0
      ? `🟡 ${aggregate.warning} worker warning`
      : `🟢 Semua sistem healthy · ${aggregate.healthy} workers aman`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Settings className="size-3.5" />
            <span>System</span>
            <span className="text-border">/</span>
            <span>Ops Dashboard</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Operations Center
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{opsStatus}</p>
        </div>
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara pakai Ops Dashboard"
        steps={[
          {
            emoji: "1",
            title: "Lihat 4 health summary cards",
            description: "Worker health, open alerts, schedule health, credential health. Warna = status (green/yellow/red).",
          },
          {
            emoji: "2",
            title: "Cek 'Silent Fail' dan 'Open Alerts'",
            description: "Silent-fail worker dan open alerts > 0 = perlu investigation. Klik untuk drill down.",
          },
          {
            emoji: "3",
            title: "Lihat schedule health",
            description: "Stale cron = belum jalan lama. Klik ke Schedules page untuk run manual.",
          },
          {
            emoji: "4",
            title: "Drill down ke sub-page untuk detail",
            description: "Workers, Alerts, Schedules, Credentials — semua punya page detail. Link dari card.",
          },
        ]}
        tips={[
          "Ops Dashboard = overview. Untuk fix specific issue, ke sub-page.",
          "Cross-reference: kalau worker error + credential failed = API connection issue.",
          "System down? Cek System Health page untuk diagnosis lengkap.",
        ]}
      />

      {/* ── Health Summary (4 big cards) ── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        <Card className={cn(
          "border-2 transition-colors",
          aggregate.silentFail > 0 ? "border-destructive/50/50" : aggregate.warning > 0 ? "border-warning/50/50" : "border-success/50/30"
        )}>
          <CardContent className="py-4">
            <div className="flex items-center gap-3">
              <div className={cn(
                "size-10 rounded-lg flex items-center justify-center",
                aggregate.silentFail > 0 ? "bg-destructive/10 dark:bg-destructive/30" : aggregate.warning > 0 ? "bg-warning/10 dark:bg-warning/30" : "bg-success/10 dark:bg-success/30"
              )}>
                <Cpu className={cn(
                  "size-5",
                  aggregate.silentFail > 0 ? "text-destructive" : aggregate.warning > 0 ? "text-warning" : "text-success"
                )} />
              </div>
              <div>
                <div className="text-2xl font-bold">{aggregate.healthy}/{aggregate.total}</div>
                <div className="text-xs text-muted-foreground">Workers Sehat</div>
              </div>
            </div>
            {needsAttentionCount > 0 && (
              <div className="mt-2 text-xs text-warning dark:text-warning/80">
                {aggregate.silentFail > 0 && `${aggregate.silentFail} silent-fail `}
                {aggregate.warning > 0 && `${aggregate.warning} warning `}
                {aggregate.stale > 0 && `${aggregate.stale} stale`}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className={cn(
          "border-2 transition-colors",
          (scheduleSummary?.with_failures ?? 0) > 0 ? "border-warning/50/50" : "border-success/50/30"
        )}>
          <CardContent className="py-4">
            <div className="flex items-center gap-3">
              <div className={cn(
                "size-10 rounded-lg flex items-center justify-center",
                (scheduleSummary?.with_failures ?? 0) > 0 ? "bg-warning/10 dark:bg-warning/30" : "bg-success/10 dark:bg-success/30"
              )}>
                <CalendarClock className={cn(
                  "size-5",
                  (scheduleSummary?.with_failures ?? 0) > 0 ? "text-warning" : "text-success"
                )} />
              </div>
              <div>
                <div className="text-2xl font-bold">{scheduleSummary?.enabled ?? 0}/{scheduleSummary?.total ?? schedules.length}</div>
                <div className="text-xs text-muted-foreground">Active Schedules</div>
              </div>
            </div>
            {(scheduleSummary?.with_failures ?? 0) > 0 && (
              <div className="mt-2 text-xs text-warning dark:text-warning/80">
                {scheduleSummary?.with_failures} dengan failure
              </div>
            )}
          </CardContent>
        </Card>

        <Card className={cn(
          "border-2 transition-colors",
          invalidCredentials.length > 0 ? "border-destructive/50/50" : "border-success/50/30"
        )}>
          <CardContent className="py-4">
            <div className="flex items-center gap-3">
              <div className={cn(
                "size-10 rounded-lg flex items-center justify-center",
                invalidCredentials.length > 0 ? "bg-destructive/10 dark:bg-destructive/30" : "bg-success/10 dark:bg-success/30"
              )}>
                <PlugZap className={cn(
                  "size-5",
                  invalidCredentials.length > 0 ? "text-destructive" : "text-success"
                )} />
              </div>
              <div>
                <div className="text-2xl font-bold">{credentialChecks.length - invalidCredentials.length}/{credentialChecks.length}</div>
                <div className="text-xs text-muted-foreground">Credentials Valid</div>
              </div>
            </div>
            {invalidCredentials.length > 0 && (
              <div className="mt-2 text-xs text-destructive dark:text-destructive/80">
                {invalidCredentials.length} failed: {invalidCredentials.map((c) => c.platform).join(", ")}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className={cn(
          "border-2 transition-colors",
          openAlerts > 0 ? "border-warning/50/50" : "border-success/50/30"
        )}>
          <CardContent className="py-4">
            <div className="flex items-center gap-3">
              <div className={cn(
                "size-10 rounded-lg flex items-center justify-center",
                openAlerts > 0 ? "bg-warning/10 dark:bg-warning/30" : "bg-success/10 dark:bg-success/30"
              )}>
                <Activity className={cn(
                  "size-5",
                  openAlerts > 0 ? "text-warning" : "text-success"
                )} />
              </div>
              <div>
                <div className="text-2xl font-bold">{openAlerts}</div>
                <div className="text-xs text-muted-foreground">Alert Terbuka</div>
              </div>
            </div>
            {health?.critical_alerts ? (
              <div className="mt-2 text-xs text-destructive dark:text-destructive/80">
                {health.critical_alerts} kritis
              </div>
            ) : (
              <div className="mt-2 text-xs text-success dark:text-success/80">
                No critical issues
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Tabs ── */}
      <div role="tablist" aria-label="Operations sections" className="flex items-center gap-1 border-b overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
              e.preventDefault();
              const idx = TABS.findIndex((x) => x.key === tab);
              let next = idx;
              if (e.key === "ArrowRight") next = (idx + 1) % TABS.length;
              else if (e.key === "ArrowLeft") next = (idx - 1 + TABS.length) % TABS.length;
              else if (e.key === "Home") next = 0;
              else if (e.key === "End") next = TABS.length - 1;
              setTab(TABS[next].key);
            }}
            className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              tab === t.key
                ? "border-b-2 border-primary text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* ── Tab Content ── */}
      {tab === "workers" && (
        <WorkersTab
          workers={workers}
          workerByCategory={workerByCategory}
          healthyCollapsed={healthyCollapsed}
          setHealthyCollapsed={setHealthyCollapsed}
        />
      )}
      {tab === "schedules" && (
        <SchedulesTab schedules={sortedSchedules} summary={scheduleSummary} />
      )}
      {tab === "crons" && (
        <CronsTab linuxCrons={linuxCrons} />
      )}
      {tab === "system" && (
        <SystemTab
          health={health}
          coreServices={coreServices}
          workers={workers}
          credentialChecks={credentialChecks}
        />
      )}
    </div>
  );
}

/* ─── Workers Tab ───────────────────────────────────────────────────── */

function WorkersTab({
  workers,
  workerByCategory,
  healthyCollapsed,
  setHealthyCollapsed,
}: {
  workers: WorkerItem[];
  workerByCategory: Record<string, WorkerItem[]>;
  healthyCollapsed: boolean;
  setHealthyCollapsed: (v: boolean) => void;
}) {
  return (
    <div className="space-y-3">
      {CATEGORY_ORDER.map((cat) => {
        const items = workerByCategory[cat] ?? [];
        if (items.length === 0) return null;
        const meta = CAT_META[cat];
        const isHealthy = cat === "HEALTHY";
        const isDisabled = cat === "DISABLED";
        const isCollapsible = isHealthy || isDisabled;
        const collapsed = isHealthy ? healthyCollapsed : isDisabled;

        if (isCollapsible) {
          return (
            <Card key={cat}>
              <button
                type="button"
                onClick={() => {
                  if (isHealthy) setHealthyCollapsed(!healthyCollapsed);
                }}
                className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-muted/30 transition-colors"
              >
                <span className="text-sm font-medium flex items-center gap-2">
                  <span>{meta.emoji}</span>
                  {meta.label} ({items.length})
                </span>
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  {collapsed ? "Click to expand" : "Click to collapse"}
                  {collapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </span>
              </button>
              {!collapsed && (
                <CardContent className="p-3 space-y-2">
                  {items.map((w) => (
                    <WorkerRow key={w.worker_name} worker={w} />
                  ))}
                </CardContent>
              )}
            </Card>
          );
        }

        return (
          <div key={cat} className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground px-1">
              <span>{meta.emoji}</span>
              {meta.label} ({items.length})
              {cat === "SILENT_FAIL" && (
                <AdminBadge label="Perlu perhatian" tone="rose" className="text-xs ml-2" />
              )}
            </div>
            {items.map((w) => (
              <WorkerRow key={w.worker_name} worker={w} />
            ))}
          </div>
        );
      })}
      <div className="text-center">
        <Button asChild variant="outline" size="sm">
          <Link href="/admin/workers">
            Manage All Workers &rarr;
          </Link>
        </Button>
      </div>
    </div>
  );
}

/* ─── Worker Row ────────────────────────────────────────────────────── */

function WorkerRow({ worker }: { worker: WorkerItem }) {
  const cat = categorizeWorker(worker);
  const meta = CAT_META[cat];
  const failures = worker.consecutive_failures || 0;

  return (
    <Card>
      <CardContent className="p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Link href={`/admin/workers?search=${worker.worker_name}`} className="text-sm font-medium truncate hover:underline">{worker.worker_name}</Link>
              <AdminBadge label={meta.label} tone={meta.tone} className="text-xs" />
              {failures > 0 && (
                <span className="text-xs text-destructive dark:text-destructive/80">{failures}× failed</span>
              )}
            </div>
            <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
              {worker.last_run && (
                <span>Run: <RelativeTime iso={worker.last_run} /></span>
              )}
              {worker.last_success && (
                <span>Success: <RelativeTime iso={worker.last_success} /></span>
              )}
            </div>
            {worker.error_message && (
              <p className="text-xs text-destructive dark:text-destructive/80 truncate mt-1">{worker.error_message}</p>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/* ─── Schedules Tab ─────────────────────────────────────────────────── */

function SchedulesTab({
  schedules,
  summary,
}: {
  schedules: ScheduleEntry[];
  summary: SchedulesSummary | null;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const groups = useMemo(() => {
    const m: Record<string, ScheduleEntry[]> = {};
    for (const s of schedules) {
      const g = s.group || "other";
      if (!m[g]) m[g] = [];
      m[g].push(s);
    }
    return m;
  }, [schedules]);

  const groupOrder = Object.keys(groups).sort();

  return (
    <div className="space-y-3">
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatCard title="Total" value={summary.total} icon={CalendarClock} description="scheduled jobs" />
          <StatCard title="Enabled" value={summary.enabled} icon={CheckCircle2} description="active" />
          <StatCard title="With Failures" value={summary.with_failures} icon={AlertTriangle} description="need attention" />
          <StatCard title="Never Run" value={summary.never_run} icon={Clock} description="not yet executed" />
        </div>
      )}

      {groupOrder.map((group) => {
        const items = groups[group];
        const failedItems = items.filter((s) => (s.worker_status?.consecutive_failures ?? 0) > 0 || s.worker_status?.status === "error");
        const okItems = items.filter((s) => (s.worker_status?.consecutive_failures ?? 0) === 0 && s.worker_status?.status !== "error");
        const isCollapsed = collapsed[group] ?? (failedItems.length === 0);

        return (
          <Card key={group}>
            <button
              type="button"
              onClick={() => setCollapsed((prev) => ({ ...prev, [group]: !isCollapsed }))}
              className="w-full px-4 py-2.5 flex items-center justify-between hover:bg-muted/30 transition-colors"
            >
              <span className="text-sm font-medium flex items-center gap-2">
                <span className="capitalize">{group}</span>
                ({items.length})
                {failedItems.length > 0 && (
                  <AdminBadge label={`${failedItems.length} failed`} tone="rose" className="text-xs" />
                )}
              </span>
              <span className="text-xs text-muted-foreground flex items-center gap-1">
                {isCollapsed ? "Click to expand" : "Click to collapse"}
                {isCollapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </span>
            </button>
            {!isCollapsed && (
              <CardContent className="p-3 space-y-2">
                {failedItems.map((s) => (
                  <ScheduleRow key={s.id} schedule={s} />
                ))}
                {okItems.map((s) => (
                  <ScheduleRow key={s.id} schedule={s} />
                ))}
              </CardContent>
            )}
          </Card>
        );
      })}
      <div className="text-center">
        <Button asChild variant="outline" size="sm">
          <Link href="/admin/schedules">
            Manage All Schedules &rarr;
          </Link>
        </Button>
      </div>
    </div>
  );
}

function ScheduleRow({ schedule }: { schedule: ScheduleEntry }) {
  const ws = schedule.worker_status;
  const hasFailure = (ws?.consecutive_failures ?? 0) > 0 || ws?.status === "error";
  const humanSchedule = humanizeCron(schedule.schedule);

  return (
    <div className={cn(
      "flex items-center justify-between gap-3 px-3 py-2 rounded-md border",
      hasFailure ? "border-destructive/30 dark:border-destructive/80/50 bg-destructive/5/30 dark:bg-destructive/10" : "border-border/60"
    )}>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{schedule.name}</span>
          {!schedule.enabled && <AdminBadge label="OFF" tone="slate" className="text-xs" />}
          {hasFailure && (
            <AdminBadge label={`${ws?.consecutive_failures ?? 0}× fail`} tone="rose" className="text-xs" />
          )}
        </div>
        <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
          <span className="font-mono">{humanSchedule}</span>
          {ws?.last_run && <span>Last: <RelativeTime iso={ws.last_run} /></span>}
        </div>
        {ws?.last_error && (
          <p className="text-xs text-destructive dark:text-destructive/80 truncate mt-1">{ws.last_error}</p>
        )}
      </div>
      <AdminBadge
        tone={ws?.status === "success" ? "emerald" : ws?.status === "error" ? "rose" : "slate"}
        label={ws?.status ?? "—"}
        className="text-xs"
      />
    </div>
  );
}

/* ─── Crons Tab ─────────────────────────────────────────────────────── */

function CronsTab({ linuxCrons }: { linuxCrons: string[] }) {
  if (linuxCrons.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          No Linux cron jobs found.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-sm text-muted-foreground px-1">
        {linuxCrons.length} cron entries ditemukan di Linux system
      </div>
      {linuxCrons.map((c, i) => {
        const humanReadable = humanizeCron(c);
        return (
          <Card key={i}>
            <CardContent className="py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{humanReadable}</div>
                  <div className="text-xs text-muted-foreground font-mono mt-0.5 break-all">{c}</div>
                </div>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

/* ─── System Tab ────────────────────────────────────────────────────── */

function SystemTab({
  health,
  coreServices,
  workers,
  credentialChecks,
}: {
  health: HealthSummaryResponse | null;
  coreServices: Array<{ name: string; label: string; icon: React.ComponentType<{ className?: string }> }>;
  workers: WorkerItem[];
  credentialChecks: { platform: string; is_valid: number; response_ms: number; error_message: string | null; checked_at: string }[];
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* Service Health */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">Service Health</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {coreServices.map((svc) => {
            const workerMatch = workers.find(
              (w) => w.worker_name === svc.name || w.worker_name.includes(svc.name.replace("agency-", ""))
            );
            const isRunning = workerMatch?.status === "success" || workerMatch?.status === "active";
            const SvcIcon = svc.icon;
            return (
              <div key={svc.name} className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <SvcIcon className="size-4 text-muted-foreground" />
                  <span className="text-sm font-medium">{svc.label}</span>
                </div>
                <AdminBadge tone={isRunning ? "emerald" : "rose"} label={isRunning ? "Online" : "Offline"} />
              </div>
            );
          })}
          <div className="border-t pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Database className="size-4 text-muted-foreground" />
                <span className="text-sm font-medium">SQLite (WAL)</span>
              </div>
              <AdminBadge tone="emerald" label="Connected" />
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="size-4 text-muted-foreground" />
                <span className="text-sm font-medium">API Server</span>
              </div>
              <AdminBadge tone="emerald" label="Online" />
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <PlugZap className="size-4 text-muted-foreground" />
                <span className="text-sm font-medium">WebSocket</span>
              </div>
              <AdminBadge tone="slate" label="Siap" />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Credential Status */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base font-semibold">Status Kredensial</CardTitle>
            <Link href="/admin/ops/credentials" className="text-xs text-primary hover:underline">
              Kelola &rarr;
            </Link>
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          {credentialChecks.length > 0 ? credentialChecks.map((c) => (
            <div key={c.platform} className="flex items-center justify-between text-xs">
              <span className="font-medium">{c.platform}</span>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground font-mono tabular-nums">{c.response_ms}ms</span>
                <AdminBadge tone={c.is_valid ? "emerald" : "rose"} label={c.is_valid ? "Valid" : "Failed"} />
              </div>
            </div>
          )) : (
            <p className="text-xs text-muted-foreground">No credential data</p>
          )}
        </CardContent>
      </Card>

      {/* Division Health */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">Skor Divisi</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {health?.division_health
            ? Object.entries(health.division_health).map(([div, score]) => {
                const tone: "emerald" | "amber" | "rose" | "slate" =
                  score >= 60 ? "emerald" : score >= 20 ? "amber" : score > 0 ? "rose" : "slate";
                return (
                  <div key={div} className="flex items-center justify-between text-xs">
                    <span className="font-medium capitalize">{div.replace(/_/g, " ")}</span>
                    <div className="flex items-center gap-2">
                      <div className="w-16 h-1.5 rounded-full bg-muted overflow-hidden">
                        <div
                          className={cn(
                            "h-full rounded-full",
                            tone === "emerald" && "bg-success/50",
                            tone === "amber" && "bg-warning/50",
                            tone === "rose" && "bg-destructive/50",
                            tone === "slate" && "bg-muted-foreground/30",
                          )}
                          style={{ width: `${Math.max(score, 2)}%` }}
                        />
                      </div>
                      <AdminBadge tone={tone} label={score} />
                    </div>
                  </div>
                );
              })
            : <p className="text-xs text-muted-foreground">No division data</p>}
        </CardContent>
      </Card>

      {/* Runtime Stats */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-semibold">Runtime Sistem</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-muted-foreground">Queues (Brain)</div>
              <div className="font-semibold tabular-nums">{health?.queues?.brain?.count ?? 0}</div>
            </div>
            <div>
              <div className="text-muted-foreground">Queues (Human)</div>
              <div className="font-semibold tabular-nums">{health?.queues?.human?.count ?? 0}</div>
            </div>
            <div>
              <div className="text-muted-foreground">Queues (Worker)</div>
              <div className="font-semibold tabular-nums">{health?.queues?.worker?.count ?? 0}</div>
            </div>
            <div>
              <div className="text-muted-foreground">Active Clients</div>
              <div className="font-semibold tabular-nums">{health?.active_clients ?? 0} / {health?.total_clients ?? 0}</div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
