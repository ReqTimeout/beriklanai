import { CheckCircle2, AlertCircle, Pause, Clock, ZapOff } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DonutChart } from "@/components/ui/donut-chart";
import { AdminBadge } from "@/components/admin/admin-badge";

export interface WorkerStatusCounts {
  total: number;
  success: number;
  disabled: number;
  stale: number;
  idle: number;
  error: number;
  other: number;
}

interface WorkerStatusBreakdownProps {
  counts: WorkerStatusCounts;
}

const STATUS_META: Record<
  string,
  { color: string; label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  success: { color: "oklch(0.65 0.18 145)", label: "Healthy", icon: CheckCircle2 },
  error: { color: "oklch(0.577 0.245 27.325)", label: "Error", icon: AlertCircle },
  stale: { color: "oklch(0.78 0.16 80)", label: "Stale", icon: Clock },
  idle: { color: "oklch(0.65 0.18 230)", label: "Idle", icon: Pause },
  disabled: { color: "oklch(0.55 0.02 247)", label: "Disabled", icon: ZapOff },
  other: { color: "oklch(0.5 0.02 247)", label: "Other", icon: Pause },
};

export function WorkerStatusBreakdown({
  counts,
}: WorkerStatusBreakdownProps) {
  // Exclude disabled from total so the % reflects ACTIVE workers only.
  const activeTotal = counts.total - counts.disabled;
  const healthyPct =
    activeTotal > 0
      ? Math.round((counts.success / activeTotal) * 100)
      : 0;

  const problemWorkers =
    counts.error + counts.stale + (counts.idle > 0 ? 0 : 0) + counts.other;

  const donutData = [
    { label: "Healthy", value: counts.success, color: STATUS_META.success.color },
    { label: "Error", value: counts.error, color: STATUS_META.error.color },
    { label: "Stale", value: counts.stale, color: STATUS_META.stale.color },
    { label: "Idle", value: counts.idle, color: STATUS_META.idle.color },
    { label: "Disabled", value: counts.disabled, color: STATUS_META.disabled.color },
  ].filter((d) => d.value > 0);

  const overallTone: "emerald" | "amber" | "rose" =
    healthyPct >= 95 ? "emerald" : healthyPct >= 80 ? "amber" : "rose";

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-base font-semibold">
              Worker Health
            </CardTitle>
            <CardDescription className="mt-0.5">
              {counts.total} terdaftar · {counts.disabled} disabled ·{" "}
              {problemWorkers} butuh perhatian
            </CardDescription>
          </div>
          <AdminBadge
            tone={overallTone}
            label={
              healthyPct >= 95
                ? "Sehat"
                : healthyPct >= 80
                  ? "Perlu dicek"
                  : "Kritis"
            }
          />
        </div>
      </CardHeader>
      <CardContent>
        <div className="flex items-center gap-4">
          <DonutChart
            data={donutData}
            size={130}
            thickness={18}
            centerLabel="SEHAT"
            centerValue={`${healthyPct}%`}
            className="shrink-0"
          />
          <div className="flex-1 space-y-1.5">
            {Object.entries(STATUS_META)
              .filter(([k]) => k !== "other")
              .map(([k, meta]) => {
                const value = (counts as unknown as Record<string, number>)[k] ?? 0;
                const Icon = meta.icon;
                const pct =
                  counts.total > 0 ? Math.round((value / counts.total) * 100) : 0;
                return (
                  <div
                    key={k}
                    className="flex items-center justify-between text-xs"
                  >
                    <span className="flex items-center gap-1.5">
                      <span
                        className="inline-block size-2 rounded-sm"
                        style={{ backgroundColor: meta.color }}
                      />
                      <Icon className="size-3 text-muted-foreground" />
                      <span>{meta.label}</span>
                    </span>
                    <span className="font-mono tabular-nums">
                      {value}
                      <span className="ml-1.5 text-muted-foreground">
                        {pct}%
                      </span>
                    </span>
                  </div>
                );
              })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}