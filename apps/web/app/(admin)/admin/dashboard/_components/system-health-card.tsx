import Link from "next/link";
import { Activity, BarChart3, ListTodo, Cpu, AlertCircle } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AdminBadge } from "@/components/admin/admin-badge";
import { cn } from "@/lib/utils";
import type { ControlPointItem } from "@/lib/api/types";

interface SystemHealthCardProps {
  score: number;
  controlPoints: ControlPointItem[];
  overallLabel?: string;
}

const ICON_FOR: Record<string, React.ComponentType<{ className?: string }>> = {
  queue: ListTodo,
  worker: Cpu,
  alert: AlertCircle,
  activity: Activity,
  default: BarChart3,
};

function pickIcon(label: string) {
  const k = label.toLowerCase();
  if (k.includes("queue") || k.includes("approval")) return ICON_FOR.queue;
  if (k.includes("worker") || k.includes("cron")) return ICON_FOR.worker;
  if (k.includes("alert")) return ICON_FOR.alert;
  if (k.includes("activity") || k.includes("event")) return ICON_FOR.activity;
  return ICON_FOR.default;
}

const STATUS_BAR: Record<string, string> = {
  green: "bg-success",
  yellow: "bg-warning",
  red: "bg-destructive",
};

function computePercent(cp: ControlPointItem): number {
  const m = (cp.metrics ?? {}) as Record<string, number>;
  const status = (cp.status ?? "").toLowerCase();

  if (m.stalePendingApproval !== undefined && m.pendingApproval !== undefined) {
    const total = m.pendingApproval || 1;
    const stale = m.stalePendingApproval || 0;
    return Math.max(0, Math.min(100, Math.round(100 - (stale / total) * 100)));
  }
  if (m.redLine !== undefined && m.total !== undefined) {
    const total = m.total || 1;
    return Math.max(
      0,
      Math.min(100, Math.round(((total - m.redLine) / total) * 100)),
    );
  }
  if (m.delivered24h !== undefined && m.failed24h !== undefined) {
    const sent = m.sent24h ?? m.delivered24h;
    const total = (sent ?? 0) + (m.failed24h ?? 0);
    if (total === 0) return status === "green" ? 100 : 0;
    return Math.round(((sent ?? 0) / total) * 100);
  }
  if (status === "green") return 100;
  if (status === "yellow") return 60;
  if (status === "red") return 25;
  return 0;
}

function bucket(score: number): "ok" | "warn" | "bad" {
  if (score >= 80) return "ok";
  if (score >= 50) return "warn";
  return "bad";
}

export function SystemHealthCard({
  score,
  controlPoints,
  overallLabel,
}: SystemHealthCardProps) {
  const rounded = Math.round(score);
  const b = bucket(rounded);
  const tone: "emerald" | "amber" | "rose" = b === "ok" ? "emerald" : b === "warn" ? "amber" : "rose";
  const badgeLabel =
    overallLabel ??
    (rounded >= 80 ? "Sehat" : rounded >= 50 ? "Perlu perhatian" : "Kritis");

  const red = controlPoints.filter((cp) => cp.status === "red").length;
  const yellow = controlPoints.filter((cp) => cp.status === "yellow").length;
  const green = controlPoints.filter((cp) => cp.status === "green").length;

  const summary =
    controlPoints.length === 0
      ? "No control points yet"
      : `${controlPoints.length} titik kontrol: ${red} kritis, ${yellow} warning, ${green} sehat`;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-base font-semibold">
              System Health
            </CardTitle>
            <CardDescription className="mt-0.5">{summary}</CardDescription>
          </div>
          <AdminBadge tone={tone} label={badgeLabel} />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Agency Health Score */}
        <div className="flex items-baseline justify-between rounded-lg border border-border/60 bg-muted/30 px-4 py-3">
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Agency Health Score
            </div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span
                className={cn(
                  "text-3xl font-bold tabular-nums tracking-tight",
                  b === "ok" && "text-success",
                  b === "warn" && "text-warning",
                  b === "bad" && "text-destructive",
                )}
              >
                {rounded}
              </span>
              <span className="text-sm text-muted-foreground">/100</span>
            </div>
          </div>
          <div className="text-right text-xs text-muted-foreground">
            Composite dari control points
          </div>
        </div>

        {/* Control points list */}
        <div className="space-y-2.5">
          {controlPoints.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No control points reported yet.
            </p>
          ) : (
            controlPoints.slice(0, 6).map((cp) => {
              const Icon = pickIcon(cp.label);
              const status = (cp.status ?? "red").toLowerCase();
              const percent = computePercent(cp);
              const bar = STATUS_BAR[status] ?? STATUS_BAR.red;
              const m = (cp.metrics ?? {}) as Record<string, number>;
              return (
                <div key={cp.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate text-sm font-medium">
                        {cp.label}
                      </span>
                    </span>
                    <AdminBadge
                      tone={
                        status === "green"
                          ? "emerald"
                          : status === "yellow"
                            ? "amber"
                            : "rose"
                      }
                      label={
                        cp.labelStatus ??
                        (status === "green"
                          ? "Sehat"
                          : status === "yellow"
                            ? "Degraded"
                            : "Kritis")
                      }
                    />
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn("h-full transition-all", bar)}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  {cp.summary && (
                    <p className="text-xs text-muted-foreground">
                      {cp.summary}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>

        <Link
          href="/admin/control-points"
          className="block text-center text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          Lihat semua control points →
        </Link>
      </CardContent>
    </Card>
  );
}