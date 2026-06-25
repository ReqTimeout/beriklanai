import {
  Cog,
  CheckCircle2,
  XCircle,
  AlertOctagon,
  Clock,
  PlayCircle,
  ListTodo,
} from "lucide-react";
import { StatCard } from "@/components/layout/stat-card";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { summarizeWorkerHealth, relativeTime } from "@/lib/api/admin";
import type { WorkerQueueResponse, WorkerHealthEntry } from "@/lib/api/types";

const STATUS_TONE: Record<string, "success" | "destructive" | "warning" | "secondary" | "info"> = {
  success: "success",
  failed: "destructive",
  error: "destructive",
  stale: "warning",
  disabled: "secondary",
  idle: "info",
};

export interface WorkerTabProps {
  data: WorkerQueueResponse | null;
}

export function WorkerTab({ data }: WorkerTabProps) {
  const stats = data?.stats;
  const health = data?.workerHealth || [];
  const counts = summarizeWorkerHealth(health);
  // Surface: errored first, then stale, then disabled, then success
  const attention = health
    .filter((w) => {
      const s = String(w.status || "").toLowerCase();
      return s === "error" || s === "stale" || (w.consecutive_failures ?? 0) > 0;
    })
    .sort((a, b) => (b.consecutive_failures ?? 0) - (a.consecutive_failures ?? 0));
  const healthy = health.filter((w) => String(w.status || "").toLowerCase() === "success");
  const disabled = health.filter((w) => String(w.status || "").toLowerCase() === "disabled");

  return (
    <div className="space-y-4">
      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
        <StatCard
          title="Pending exec"
          value={stats?.pendingExecution ?? data?.pending ?? 0}
          icon={ListTodo}
          description={`${stats?.running ?? data?.running ?? 0} running now`}
        />
        <StatCard
          title="Completed 24h"
          value={stats?.completed24h ?? data?.completed ?? 0}
          icon={CheckCircle2}
          description={`${stats?.failed7d ?? data?.failed ?? 0} failed 7d`}
        />
        <StatCard
          title="Healthy"
          value={`${counts.healthy}/${counts.total}`}
          icon={PlayCircle}
          description={`${stats?.erroredWorkers ?? counts.errored} errored workers`}
        />
        <StatCard
          title="Stale"
          value={counts.stale}
          icon={Clock}
          description={`${counts.disabled} disabled`}
        />
      </div>

      {/* Workers needing attention */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <AlertOctagon className="size-3.5 text-destructive" />
            Needs attention ({attention.length})
          </CardTitle>
          <CardDescription>
            Workers with errors, stale runs, or consecutive failures
          </CardDescription>
        </CardHeader>
        <CardContent>
          {attention.length === 0 ? (
            <div className="rounded-md border border-dashed bg-muted/20 px-4 py-8 text-center">
              <CheckCircle2 className="mx-auto mb-2 size-5 text-success" />
              <p className="text-sm font-medium">All workers healthy</p>
              <p className="text-xs text-muted-foreground">
                No errors, no stale runs, no consecutive failures.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {attention.map((w, i) => (
                <WorkerRow key={w.key ?? `${w.worker_name}-${i}`} worker={w} />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Healthy workers (collapsed-ish) */}
      {healthy.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <CheckCircle2 className="size-3.5 text-success" />
              Healthy ({healthy.length})
            </CardTitle>
            <CardDescription>
              Workers running on schedule with successful last-run
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-1">
              {healthy.slice(0, 10).map((w, i) => (
                <WorkerRow key={w.key ?? `${w.worker_name}-${i}`} worker={w} compact />
              ))}
              {healthy.length > 10 && (
                <p className="pt-1 text-center text-xs text-muted-foreground">
                  + {healthy.length - 10} more healthy workers
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Disabled workers */}
      {disabled.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <Cog className="size-3.5 text-muted-foreground" />
              Disabled ({disabled.length})
            </CardTitle>
            <CardDescription>
              Workers turned off (intentionally or stale config)
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-1">
              {disabled.slice(0, 8).map((w, i) => (
                <WorkerRow key={w.key ?? `${w.worker_name}-${i}`} worker={w} compact />
              ))}
              {disabled.length > 8 && (
                <p className="pt-1 text-center text-xs text-muted-foreground">
                  + {disabled.length - 8} more disabled workers
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function WorkerRow({ worker, compact }: { worker: WorkerHealthEntry; compact?: boolean }) {
  const status = String(worker.status || "unknown").toLowerCase();
  const ageMin = worker.age_minutes ?? 0;
  return (
    <div className="flex items-center gap-2 rounded-md border bg-card/30 px-3 py-1.5 text-xs">
      <Badge
        variant={STATUS_TONE[status] || "secondary"}
        className="shrink-0 text-[9px] uppercase"
      >
        {status}
      </Badge>
      <span className="min-w-0 flex-1 truncate font-mono">
        {worker.worker_name || worker.key || "unknown"}
      </span>
      {worker.consecutive_failures ? (
        <span className="shrink-0 text-xs text-destructive tabular-nums">
          {worker.consecutive_failures}× fail
        </span>
      ) : null}
      {compact ? null : worker.error_message ? (
        <span className="hidden max-w-[300px] truncate text-xs text-muted-foreground md:inline">
          {worker.error_message}
        </span>
      ) : null}
      <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
        {ageMin > 0 ? formatAge(ageMin) : "—"}
      </span>
      <span className="hidden shrink-0 text-right text-xs text-muted-foreground sm:inline">
        {worker.last_run ? relativeTime(worker.last_run) : ""}
      </span>
    </div>
  );
}

function formatAge(min: number): string {
  if (min < 60) return `${min}m`;
  if (min < 60 * 24) return `${Math.floor(min / 60)}h`;
  return `${Math.floor(min / (60 * 24))}d`;
}
