import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { DashboardCard, DashboardCardActions } from "@/components/admin/dashboard-card";
import { PercentageChangeBadge } from "@/components/admin/percentage-change-badge";

/**
 * StatCard — KPI card with value + trend (semantic tokens).
 *
 * Migrated from inline amber/red colors to semantic design tokens
 * (text-success / text-warning / text-destructive). Uses DashboardCard
 * primitive under the hood.
 */
type Tone = "default" | "warning" | "destructive" | "success" | "muted";

interface StatCardProps {
  title: string;
  value: string | number;
  description?: string;
  icon?: LucideIcon;
  trend?: {
    value: number;
    positive?: boolean;
    label?: string;
  };
  className?: string;
  tone?: Tone;
}

export function StatCard({
  title,
  value,
  description,
  icon: Icon,
  trend,
  className,
  tone = "default",
}: StatCardProps) {
  const valueClass =
    tone === "warning"
      ? "text-warning"
      : tone === "destructive"
        ? "text-destructive"
        : tone === "success"
          ? "text-success"
          : tone === "muted"
            ? "text-muted-foreground"
            : "text-foreground";

  const ringClass =
    tone === "warning"
      ? "border-warning/30"
      : tone === "destructive"
        ? "border-destructive/30"
        : tone === "success"
          ? "border-success/30"
          : tone === "muted"
            ? "border-border/50"
            : "";

  return (
    <DashboardCard
      className={cn("transition-colors", ringClass, className)}
      title={title}
      icon={Icon ? <Icon className="text-muted-foreground size-4" /> : undefined}
      action={trend ? <DashboardCardActions /> : undefined}
      size="compact"
    >
      <div
        className={cn(
          "text-2xl font-bold tabular-nums tracking-tight",
          valueClass,
        )}
      >
        {value}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
        {description && (
          <span className="text-muted-foreground">{description}</span>
        )}
        {trend && (
          <PercentageChangeBadge
            value={trend.value}
            variant="ghost"
            size="sm"
            className={cn(
              "px-0",
              trend.positive
                ? "text-success"
                : "text-destructive",
            )}
          />
        )}
      </div>
    </DashboardCard>
  );
}