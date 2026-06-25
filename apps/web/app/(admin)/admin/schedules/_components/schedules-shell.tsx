"use client";

import { useMemo, useState, useTransition, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useWSChannel, useWSStatus } from "@/components/providers/ws-provider";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Clock,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  PlayCircle,
  Pause,
  Timer,
  Search,
  Loader2,
  Power,
  CheckSquare,
  Square,
  CalendarClock,
} from "lucide-react";
import { toast } from "sonner";
import type { ScheduleEntry, SchedulesSummary } from "@/lib/api/types";
import { KpiCard, PageHeader, AdminBadge } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { runCron, toggleCron } from "@/lib/api/admin";

interface SchedulesShellProps {
  jobs: ScheduleEntry[];
  summary: SchedulesSummary;
  timestamp: string;
}

type GroupFilter = "all" | "core" | "outbound";
type StatusFilter = "all" | "with_failures" | "never_run" | "ok";

function describeCron(expr: string): string {
  const e = (expr || "").trim();
  if (!e) return "—";
  if (e === "@hourly" || e === "0 * * * *") return "Every hour";
  if (e === "@daily" || e === "0 0 * * *") return "Daily at 00:00";
  if (/^\*\/\d+ \* \* \* \*$/.test(e)) {
    const n = e.split("/")[1];
    return n === "1" ? "Every minute" : `Every ${n} minutes`;
  }
  if (/^(\d+)(,\d+)* \* \* \* \*$/.test(e)) {
    const mins = e.split(" ")[0];
    return `Hourly at :${mins.replace(",", ", :")}`;
  }
  if (/^0 \*\/\d+ \* \* \*$/.test(e)) return `Every ${e.split("/")[1]} hours`;
  if (/^(\d+) \*\/\d+ \* \* \*$/.test(e)) {
    const [m, rest] = e.split(" ");
    return `Every ${rest.split("/")[1]}h at :${m.padStart(2, "0")}`;
  }
  if (/^(\d+) (\d+) \* \* \*$/.test(e)) {
    const [m, h] = e.split(" ");
    return `Daily at ${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
  }
  return e;
}

function computeNextRun(expr: string): string | null {
  const e = (expr || "").trim();
  if (!e) return null;
  const now = new Date();
  const parts = e.split(/\s+/);
  if (parts.length !== 5) return null;

  const [cronMin, cronHour] = [parts[0], parts[1]];
  const currentMin = now.getMinutes();
  const currentHour = now.getHours();

  try {
    let nextMin = -1;
    let nextHour = -1;
    let nextDay = 0;

    if (/^\*\/\d+$/.test(cronMin)) {
      const interval = parseInt(cronMin.split("/")[1]);
      const missed = currentMin % interval;
      nextMin = missed === 0 ? currentMin : currentMin + (interval - missed);
      if (nextMin >= 60) { nextMin -= 60; nextHour = (currentHour + 1) % 24; } else { nextHour = currentHour; }
    } else if (/^\d+(,\d+)*$/.test(cronMin)) {
      const validMins = cronMin.split(",").map(Number).sort((a, b) => a - b);
      const found = validMins.find((m) => m > currentMin);
      if (found !== undefined) { nextMin = found; nextHour = currentHour; }
      else { nextMin = validMins[0]; nextHour = (currentHour + 1) % 24; }
    } else if (cronMin === "*") {
      nextMin = currentMin; nextHour = currentHour;
    } else return null;

    if (nextHour === -1) {
      nextHour = currentHour;
      if (/^\*\/\d+$/.test(cronHour)) {
        const interval = parseInt(cronHour.split("/")[1]);
        const missed = currentHour % interval;
        const h = missed === 0 ? currentHour : currentHour + (interval - missed);
        if (h >= 24) { nextDay = 1; nextHour = h - 24; } else { nextHour = h; }
      } else if (/^\d+$/.test(cronHour)) {
        const h = parseInt(cronHour);
        if (h > currentHour || (h === currentHour && nextMin > currentMin)) { nextHour = h; }
        else { nextDay = 1; nextHour = h; }
      } else if (cronHour === "*") {
        nextHour = currentHour;
      } else return null;
    }

    if (nextMin < 0 || nextHour < 0) return null;

    const next = new Date(now);
    next.setDate(next.getDate() + nextDay);
    next.setHours(nextHour, nextMin, 0, 0);
    const diffMs = next.getTime() - now.getTime();
    if (diffMs <= 0) return null;

    const diffMins = Math.round(diffMs / 60000);
    if (diffMins < 60) return `in ${diffMins} min`;
    const diffHours = Math.floor(diffMins / 60);
    const remMins = diffMins % 60;
    if (diffHours < 24) return remMins > 0 ? `in ${diffHours}h ${remMins}m` : `in ${diffHours}h`;
    return `in ${Math.floor(diffHours / 24)}d ${diffHours % 24}h`;
  } catch { return null; }
}

function lastRunLabel(job: ScheduleEntry): { label: string; tone: "emerald" | "rose" | "slate" } {
  const ws = job.worker_status;
  if (!ws?.last_run) return { label: "Never", tone: "slate" };
  const fails = ws.consecutive_failures || 0;
  const ms = Date.now() - new Date(ws.last_run).getTime();
  const mins = Math.round(ms / 60000);
  let rel = "";
  if (mins < 1) rel = "just now";
  else if (mins < 60) rel = `${mins}m ago`;
  else if (mins < 1440) rel = `${Math.floor(mins / 60)}h ago`;
  else rel = `${Math.floor(mins / 1440)}d ago`;
  if (fails > 0) return { label: `${rel} · ${fails}× fail`, tone: "rose" };
  if (ws.status === "error" || ws.status === "failed") return { label: `${rel} · error`, tone: "rose" };
  return { label: rel, tone: "emerald" };
}

export function SchedulesShell({ jobs, summary, timestamp }: SchedulesShellProps) {
  const [group, setGroup] = useState<GroupFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [q, setQ] = useState("");
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [togglePendingId, setTogglePendingId] = useState<number | null>(null);
  const [bulkPending, setBulkPending] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [, startTransition] = useTransition();
  const router = useRouter();
  const { ok: wsOk } = useWSStatus();

  const onWorkerEvent = useCallback(() => { router.refresh(); }, [router]);
  useWSChannel("workers", onWorkerEvent);

  const filtered = useMemo(() => {
    return jobs.filter((j) => {
      if (group !== "all" && j.group !== group) return false;
      if (status === "with_failures" && (j.worker_status?.consecutive_failures || 0) === 0)
        return false;
      if (status === "never_run" && j.worker_status?.last_run) return false;
      if (status === "ok" && (j.worker_status?.consecutive_failures || 0) > 0)
        return false;
      if (q && !`${j.name} ${j.script}`.toLowerCase().includes(q.toLowerCase()))
        return false;
      return true;
    });
  }, [jobs, group, status, q]);

  const attentionJobs = useMemo(() => {
    return jobs.filter(
      (j) => !j.worker_status?.last_run || (j.worker_status?.consecutive_failures || 0) > 0,
    );
  }, [jobs]);

  const handleRunNow = (job: ScheduleEntry) => {
    if (pendingId != null) return;
    setPendingId(job.id);
    startTransition(async () => {
      try {
        const res = await runCron(job.name);
        if (res?.error) throw new Error(res.error);
        toast.success(`Cron "${job.name}" started`, {
          description: res?.message ?? "Check Jobs page for output",
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Unknown error";
        toast.error(`Failed to run ${job.name}`, { description: msg });
      } finally {
        setPendingId(null);
      }
    });
  };

  const handleToggle = (job: ScheduleEntry) => {
    if (togglePendingId != null) return;
    setTogglePendingId(job.id);
    startTransition(async () => {
      try {
        const res = await toggleCron(job.name, !job.enabled);
        if (!res.ok) throw new Error(res.error || "Failed");
        toast.success(
          `Cron "${job.name}" ${!job.enabled ? "enabled" : "disabled"}`,
        );
        if (typeof window !== "undefined") window.location.reload();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Unknown error";
        toast.error(`Toggle failed for ${job.name}`, { description: msg });
      } finally {
        setTogglePendingId(null);
      }
    });
  };

  const handleBulkAction = async (action: "run" | "enable" | "disable") => {
    const selectedJobs = filtered.filter((j) => selected.has(j.id));
    if (selectedJobs.length === 0) {
      toast.warning("Select at least 1 cron");
      return;
    }
    setBulkPending(action);
    let ok = 0;
    let fail = 0;
    for (const job of selectedJobs) {
      try {
        if (action === "run") {
          const r = await runCron(job.name);
          if (r?.error) throw new Error(r.error);
        } else {
          const r = await toggleCron(job.name, action === "enable");
          if (!r.ok) throw new Error(r.error || "Failed");
        }
        ok++;
      } catch { fail++; }
    }
    setBulkPending(null);
    setSelected(new Set());
    if (action === "run") {
      toast.success(`${ok} cron executed${fail > 0 ? `, ${fail} failed` : ""}`);
    } else {
      toast.success(
        `${ok} cron ${action === "enable" ? "diaktifkan" : "dinonaktifkan"}${
          fail > 0 ? `, ${fail} failed` : ""
        }`,
      );
      if (typeof window !== "undefined") window.location.reload();
    }
  };

  const toggleSelect = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selected.size === filtered.length) setSelected(new Set());
    else setSelected(new Set(filtered.map((j) => j.id)));
  };

  const schedStatus = (summary.with_failures ?? 0) > 0
    ? `🟡 ${summary.with_failures} cron gagal · ${summary.never_run} belum jalan`
    : (summary.never_run ?? 0) > 0
      ? `🟡 ${summary.never_run} cron belum pernah jalan`
      : `🟢 ${summary.total} cron jobs semua aktif`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <CalendarClock className="size-3.5" />
            <span>System</span>
            <span className="text-border">/</span>
            <span>Schedules</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            Cron Schedules
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{schedStatus}</p>
        </div>
        <AdminBadge tone={wsOk ? "emerald" : "amber"} label={wsOk ? "LIVE" : "POLLING"} icon={wsOk ? undefined : <Loader2 className="size-3 animate-spin" />} />
      </div>

      {/* WORKFLOW GUIDE */}
      <WorkflowGuide
        title="Cara manage cron schedules"
        steps={[
          {
            emoji: "1",
            title: "Lihat kategori di atas (Enabled/Disabled/Stale)",
            description: "Enabled = cron aktif normal. Disabled = di-pause manual. Stale = belum jalan lama (>6 jam).",
          },
          {
            emoji: "2",
            title: "Cek 'Stale' lebih dulu",
            description: "Cron stale = bisa karena server down, atau crontab tidak terdaftar. Klik 'Run Now' untuk trigger manual.",
          },
          {
            emoji: "3",
            title: "Bulk action dengan checkbox",
            description: "Pilih beberapa cron, lalu Run/Enable/Disable sekaligus. Hemat waktu untuk batch operation.",
          },
          {
            emoji: "4",
            title: "Jangan disable cron kritikal",
            description: "openclaw-controller, cns-watcher, memory-indexer adalah kritikal. Disable hanya untuk maintenance window.",
          },
        ]}
        tips={[
          "Cron 'every 15 min' biasanya untuk queue processor. Jangan ubah cadence sembarangan.",
          "Cek tab 'Stale' setiap pagi — biasanya jadi bottleneck kalau lupa ada cron yang down.",
          "Klik row untuk lihat detail + execution history.",
        ]}
      />
      {selected.size > 0 && (
          <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 shadow-sm">
            <span className="text-xs font-medium">{selected.size} selected</span>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleBulkAction("run")} disabled={bulkPending !== null}>
              {bulkPending === "run" ? <Loader2 className="h-3 w-3 animate-spin" /> : <PlayCircle className="h-3 w-3" />}
              Run
            </Button>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleBulkAction("enable")} disabled={bulkPending !== null}>
              <Power className="h-3 w-3" />
              Enable
            </Button>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleBulkAction("disable")} disabled={bulkPending !== null}>
              <Pause className="h-3 w-3" />
              Disable
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setSelected(new Set())}>Clear</Button>
          </div>
        )}

      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard label="Total" value={summary.total} icon={<Timer className="h-4 w-4" />} tone="default" />
        <KpiCard label="Enabled" value={summary.enabled} icon={<CheckCircle2 className="h-4 w-4 text-success" />} tone="ok" />
        <KpiCard label="With failures" value={summary.with_failures} icon={<AlertTriangle className="h-4 w-4 text-orange-500" />} tone={summary.with_failures > 0 ? "warn" : "default"} />
        <KpiCard label="Never run" value={summary.never_run} icon={<Clock className="h-4 w-4 text-muted-foreground" />} tone={summary.never_run > 0 ? "warn" : "default"} />
      </div>

      {/* Attention section */}
      {attentionJobs.length > 0 && (
        <Card className="border-orange-300 dark:border-orange-800/60">
          <CardHeader className="bg-orange-50/50 dark:bg-orange-900/10">
            <CardTitle className="text-base flex items-center gap-2 text-orange-700 dark:text-orange-400">
              <AlertTriangle className="h-4 w-4" />
              Perlu Perhatian ({attentionJobs.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 space-y-2">
            {attentionJobs.slice(0, 6).map((j) => (
              <div key={j.id} className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border border-border/60 bg-card">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-sm">{j.name}</span>
                    <Badge variant="outline" className="text-xs">
                      {describeCron(j.schedule)}
                    </Badge>
                    {!j.worker_status?.last_run ? (
                      <Badge variant="secondary" className="text-xs">never run</Badge>
                    ) : (j.worker_status.consecutive_failures || 0) > 0 && (
                      <Badge variant="destructive" className="text-xs">
                        {j.worker_status.consecutive_failures}× fail
                      </Badge>
                    )}
                    {!j.enabled && <Badge variant="secondary" className="text-xs">disabled</Badge>}
                  </div>
                  {j.worker_status?.last_error && (
                    <p className="text-xs text-destructive dark:text-destructive/80 truncate mt-0.5">
                      {j.worker_status.last_error}
                    </p>
                  )}
                </div>
                <Button size="sm" variant="outline" className="h-7 text-xs shrink-0" onClick={() => handleRunNow(j)} disabled={pendingId === j.id || !j.enabled}>
                  {pendingId === j.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <PlayCircle className="h-3 w-3" />}
                  Run
                </Button>
              </div>
            ))}
            {attentionJobs.length > 6 && (
              <div className="text-center text-xs text-muted-foreground pt-1">
                + {attentionJobs.length - 6} more — use filter "With failures" or "Never run"
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Filter bar */}
      <Card>
        <CardContent className="p-3">
          <div className="flex flex-col md:flex-row gap-2 items-stretch md:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search job name or script…" className="pl-8 h-8 text-sm" />
            </div>
            <div className="flex gap-1 flex-wrap">
              {(["all", "core", "outbound"] as const).map((g) => (
                <Button key={g} size="sm" variant={group === g ? "default" : "outline"} className="h-8 text-xs" onClick={() => setGroup(g)}>
                  {g}
                </Button>
              ))}
            </div>
            <div className="flex gap-1 flex-wrap">
              {(["all", "ok", "with_failures", "never_run"] as const).map((s) => (
                <Button key={s} size="sm" variant={status === s ? "default" : "outline"} className="h-8 text-xs" onClick={() => setStatus(s)}>
                  {s.replace("_", " ")}
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left">
                  <th className="px-3 py-2 w-8">
                    <button type="button" onClick={toggleSelectAll} className="text-muted-foreground hover:text-foreground" aria-label="Select all">
                      {selected.size === filtered.length && filtered.length > 0
                        ? <CheckSquare className="h-4 w-4 text-primary" />
                        : <Square className="h-4 w-4" />}
                    </button>
                  </th>
                  <th className="px-3 py-2 font-medium">Job</th>
                  <th className="px-3 py-2 font-medium">Group</th>
                  <th className="px-3 py-2 font-medium">Schedule</th>
                  <th className="px-3 py-2 font-medium">On/Off</th>
                  <th className="px-3 py-2 font-medium">Last run</th>
                  <th className="px-3 py-2 font-medium">Next run</th>
                  <th className="px-3 py-2 font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={8} className="text-center py-8 text-muted-foreground">
                      No schedules match the current filter
                    </td>
                  </tr>
                )}
                {filtered.map((j) => {
                  const ws = j.worker_status;
                  const fails = ws?.consecutive_failures || 0;
                  const rowTone = !j.enabled
                    ? "opacity-60"
                    : fails >= 3
                      ? "bg-destructive/5/40 dark:bg-destructive/10"
                      : fails > 0
                        ? "bg-orange-50/40 dark:bg-orange-900/10"
                        : "";
                  const lr = lastRunLabel(j);
                  const nextRun = computeNextRun(j.schedule);
                  return (
                    <tr key={j.id} className={`border-b last:border-0 ${rowTone}`}>
                      <td className="px-3 py-2">
                        <button type="button" onClick={() => toggleSelect(j.id)} className="text-muted-foreground hover:text-foreground" aria-label={`Select ${j.name}`}>
                          {selected.has(j.id) ? <CheckSquare className="h-4 w-4 text-primary" /> : <Square className="h-4 w-4" />}
                        </button>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium">{j.name}</div>
                        <div className="text-xs text-muted-foreground font-mono truncate max-w-xs">
                          {j.script}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant="outline" className="text-xs">{j.group}</Badge>
                      </td>
                      <td className="px-3 py-2">
                        <div className="text-xs">{describeCron(j.schedule)}</div>
                        <code className="text-xs text-muted-foreground">
                          {j.schedule}
                        </code>
                      </td>
                      <td className="px-3 py-2">
                        <Switch
                          size="sm"
                          checked={j.enabled}
                          disabled={togglePendingId === j.id}
                          onChange={() => handleToggle(j)}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <AdminBadge
                          tone={lr.tone}
                          label={lr.label}
                          className="text-xs"
                          icon={lr.tone === "emerald" ? <CheckCircle2 className="size-3" /> : lr.tone === "rose" ? <XCircle className="size-3" /> : <Clock className="size-3" />}
                        />
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {nextRun ? (
                          <span className="text-muted-foreground">{nextRun}</span>
                        ) : (
                          <span className="text-muted-foreground/50">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <Button
                          size="sm"
                          variant="default"
                          className="h-7 text-xs"
                          onClick={() => handleRunNow(j)}
                          disabled={pendingId === j.id || !j.enabled}
                          title={j.enabled ? "Run now" : "Disabled — enable first"}
                        >
                          {pendingId === j.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <PlayCircle className="h-3 w-3" />
                          )}
                          {pendingId === j.id ? "…" : "Run"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
