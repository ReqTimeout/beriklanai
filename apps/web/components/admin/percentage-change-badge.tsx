import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import {
  ArrowDown,
  ArrowUp,
  Minus,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

// ============================================================================
// PercentageChangeBadge — shadboard-style colored trend indicator
// ============================================================================

const percentageChangeVariants = cva("gap-0.5", {
  variants: {
    variant: {
      default:
        "data-[direction=up]:bg-success/15 data-[direction=up]:text-success data-[direction=down]:bg-destructive/15 data-[direction=down]:text-destructive data-[direction=flat]:bg-muted data-[direction=flat]:text-muted-foreground",
      ghost:
        "bg-transparent text-xs data-[direction=up]:text-success data-[direction=down]:text-destructive data-[direction=flat]:text-muted-foreground",
      outline:
        "border bg-transparent data-[direction=up]:text-success data-[direction=down]:text-destructive data-[direction=flat]:text-muted-foreground",
    },
    size: {
      sm: "text-xs px-1.5 py-0",
      md: "text-xs px-2 py-0.5",
      lg: "text-sm px-2.5 py-1",
    },
  },
  defaultVariants: {
    variant: "default",
    size: "md",
  },
});

export interface PercentageChangeBadgeProps
  extends Omit<React.ComponentProps<typeof Badge>, "variant" | "size"> {
  value: number;
  variant?: "default" | "ghost" | "outline";
  size?: "sm" | "md" | "lg";
  /** Invert for "down is good" semantics (e.g. bounce rate) */
  invertGood?: boolean;
  /** Show absolute value (default) vs delta only */
  showSign?: boolean;
}

function getDirection(value: number): "up" | "down" | "flat" {
  if (Math.abs(value) < 0.1) return "flat";
  return value > 0 ? "up" : "down";
}

function formatDelta(value: number, showSign: boolean): string {
  const sign = showSign ? (value > 0 ? "+" : "") : "";
  return `${sign}${value.toFixed(value % 1 === 0 ? 0 : 1)}%`;
}

export function PercentageChangeBadge({
  value,
  variant,
  size,
  invertGood = false,
  showSign = true,
  className,
  ...props
}: PercentageChangeBadgeProps) {
  const direction = getDirection(value);
  const isGood =
    direction === "flat"
      ? true
      : invertGood
        ? direction === "down"
        : direction === "up";
  const Icon =
    direction === "up" ? TrendingUp : direction === "down" ? TrendingDown : Minus;
  const Arrow =
    direction === "up" ? ArrowUp : direction === "down" ? ArrowDown : Minus;

  // When "good" doesn't match direction, show muted instead of color
  const tone = isGood ? "ok" : "warn";
  const colorClass =
    tone === "ok"
      ? "text-success bg-success/10"
      : "text-destructive bg-destructive/10";

  return (
    <span
      data-direction={direction}
      className={cn(
        "inline-flex items-center gap-1 rounded-md font-mono font-medium tabular-nums",
        variant === "ghost"
          ? ""
          : variant === "outline"
            ? "border"
            : colorClass,
        variant === "ghost" && direction === "up" && "text-success",
        variant === "ghost" && direction === "down" && "text-destructive",
        variant === "ghost" && direction === "flat" && "text-muted-foreground",
        size === "sm" && "text-xs px-1.5 py-0.5",
        size === "md" && "text-xs px-2 py-0.5",
        size === "lg" && "text-sm px-2.5 py-1",
        className,
      )}
      title={`${formatDelta(value, showSign)} vs sebelumnya`}
      {...props}
    >
      <Arrow className="size-3 shrink-0" />
      <span>{formatDelta(value, showSign)}</span>
      {size === "lg" && <Icon className="size-3.5 shrink-0" />}
    </span>
  );
}