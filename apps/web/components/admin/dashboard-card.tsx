import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { MoreHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

// ============================================================================
// DashboardCard — shadboard-inspired stat card with 3 variants
// ============================================================================

const cardContentVariants = cva("flex flex-col gap-y-3", {
  variants: {
    size: {
      compact: "p-4",
      default: "p-6",
      spacious: "p-6 pt-0",
    },
  },
  defaultVariants: {
    size: "default",
  },
});

interface DashboardCardProps extends React.ComponentProps<"div"> {
  title: string;
  subtitle?: string;
  description?: string;
  /** Period label like "Last 30 days" */
  period?: string;
  /** Right-aligned action slot (button, dropdown, etc.) */
  action?: React.ReactNode;
  /** Optional icon at top (rendered before title) */
  icon?: React.ReactNode;
  size?: VariantProps<typeof cardContentVariants>["size"];
  /** Padding override for inner content */
  contentClassName?: string;
}

/** V1: basic card with title + content slot */
export function DashboardCard({
  title,
  subtitle,
  description,
  period,
  action,
  icon,
  size = "default",
  children,
  className,
  contentClassName,
  ...props
}: DashboardCardProps) {
  return (
    <Card className={cn("gap-0", className)} {...props}>
      {(title || period || action) && (
        <CardHeader
          className={cn(
            "flex flex-row items-start justify-between gap-3 space-y-0",
            size === "compact" ? "p-4 pb-2" : "p-6 pb-3",
          )}
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            {period && (
              <CardDescription className="text-xs uppercase tracking-wider">
                {period}
              </CardDescription>
            )}
            <CardTitle className="flex items-center gap-2 text-sm font-medium leading-tight">
              {icon}
              <span>{title}</span>
            </CardTitle>
            {subtitle && (
              <p className="text-muted-foreground text-xs">{subtitle}</p>
            )}
            {description && (
              <CardDescription className="mt-1">{description}</CardDescription>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </CardHeader>
      )}
      <CardContent
        className={cn(
          size === "compact" && "p-4 pt-0",
          size === "default" && "p-6 pt-0",
          size === "spacious" && "p-6 pt-0",
          contentClassName,
        )}
      >
        {children}
      </CardContent>
    </Card>
  );
}

interface DashboardStatProps extends Omit<DashboardCardProps, "children"> {
  value: React.ReactNode;
  /** Optional trend (e.g., +12% or -5%) */
  trend?: React.ReactNode;
  /** Hint below value */
  hint?: React.ReactNode;
  /** Optional icon at top-left */
  icon?: React.ReactNode;
  /** Loading skeleton */
  loading?: boolean;
}

/** V2: stat card with value + trend (HeroKpi-style) */
export function DashboardStat({
  value,
  trend,
  hint,
  icon,
  size = "default",
  ...props
}: DashboardStatProps) {
  return (
    <DashboardCard size={size} {...props}>
      {icon && (
        <div className="text-muted-foreground flex items-center gap-2 text-xs">
          {icon}
        </div>
      )}
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-2xl font-bold tabular-nums tracking-tight">
          {value}
        </div>
        {trend}
      </div>
      {hint && (
        <p className="text-muted-foreground text-xs">{hint}</p>
      )}
    </DashboardCard>
  );
}

interface DashboardChartProps extends Omit<DashboardCardProps, "children"> {
  value: React.ReactNode;
  /** Chart slot (Sparkline, recharts, etc.) */
  chart: React.ReactNode;
  trend?: React.ReactNode;
  hint?: React.ReactNode;
}

/** V3: KPI + chart (e.g., hero KPI with sparkline) */
export function DashboardChart({
  value,
  chart,
  trend,
  hint,
  size = "spacious",
  ...props
}: DashboardChartProps) {
  return (
    <DashboardCard size={size} contentClassName="px-6 pt-0" {...props}>
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-2xl font-bold tabular-nums tracking-tight">
          {value}
        </div>
        {trend}
      </div>
      {hint && (
        <p className="text-muted-foreground text-xs">{hint}</p>
      )}
      <div className="-mb-6 -mx-6 mt-2">{chart}</div>
    </DashboardCard>
  );
}

/** Action dropdown (3-dot menu) — used in card headers */
export function DashboardCardActions({
  onView,
  onRefresh,
  onDelete,
}: {
  onView?: () => void;
  onRefresh?: () => void;
  onDelete?: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="text-muted-foreground hover:text-foreground -mr-2 size-7"
      aria-label="Card actions"
    >
      <MoreHorizontal className="size-4" />
    </Button>
  );
}