"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Sparkline, type SparklineTone } from "@/components/ui/sparkline";
import { motion } from "framer-motion";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { NumberTicker } from "@/components/ui/magic/number-ticker";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import { BorderBeam } from "@/components/ui/magic/border-beam";

export type HeroKpiTone = "neutral" | "ok" | "warn" | "bad";

const TONE_VALUE: Record<HeroKpiTone, string> = {
  neutral: "text-foreground",
  ok: "text-success",
  warn: "text-warning",
  bad: "text-destructive",
};

const TONE_ACCENT: Record<HeroKpiTone, string> = {
  neutral: "bg-muted text-muted-foreground",
  ok: "bg-success/15 text-success",
  warn: "bg-warning/15 text-warning",
  bad: "bg-destructive/15 text-destructive",
};

const TONE_SPARKLINE: Record<HeroKpiTone, SparklineTone> = {
  neutral: "neutral",
  ok: "ok",
  warn: "warn",
  bad: "bad",
};

const TONE_GRADIENT: Record<HeroKpiTone, { from: string; to: string }> = {
  neutral: { from: "#64748b", to: "#475569" },
  ok: { from: "#10b981", to: "#14b8a6" },
  warn: { from: "#f59e0b", to: "#f97316" },
  bad: { from: "#f43f5e", to: "#e11d48" },
};

export function HeroKpi({
  label,
  value,
  icon,
  sub,
  hint,
  tone = "neutral",
  href,
  sparklineData,
  trend,
  variant = "default",
}: {
  label: string;
  value: ReactNode;
  icon: ReactNode;
  sub?: ReactNode;
  hint?: ReactNode;
  tone?: HeroKpiTone;
  href?: string;
  sparklineData?: number[];
  trend?: "up" | "down" | "flat";
  variant?: "default" | "compact" | "hero";
}) {
  const Container = href ? motion.a : motion.div;
  const containerProps = href ? { href } : {};
  const TrendIcon = trend === "up" ? "↑" : trend === "down" ? "↓" : "→";
  const trendColor = trend === "up" ? "text-success dark:text-success/80" : trend === "down" ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground";

  const variantClasses = {
    default: "p-3 sm:p-5",
    compact: "p-2.5 sm:p-3",
    hero: "p-5 sm:p-6",
  };

  const valueSizeClasses = {
    default: "text-2xl sm:text-3xl",
    compact: "text-xl sm:text-2xl",
    hero: "text-3xl sm:text-4xl lg:text-5xl",
  };

  const iconSizeClasses = {
    default: "size-8 sm:size-10",
    compact: "size-7 sm:size-8",
    hero: "size-10 sm:size-12",
  };

  const numericValue = typeof value === "number" ? value : null;

  return (
    <BlurFade delay={0.05} inView>
      <Container
        {...containerProps}
        className={cn(
          "group block rounded-xl transition-all duration-200 cursor-pointer",
          "hover:shadow-lg hover:shadow-black/5",
          variantClasses[variant],
          href && "hover:border-foreground/30",
        )}
      >
        <MagicCard
          gradientFrom={TONE_GRADIENT[tone].from}
          gradientTo={TONE_GRADIENT[tone].to}
          className="h-full"
        >
          <div className={cn("h-full", variantClasses[variant])}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {label}
                </div>
                <div className="flex items-baseline gap-2">
                  <div
                    className={cn(
                      "font-bold tabular-nums tracking-tight leading-none",
                      valueSizeClasses[variant],
                      TONE_VALUE[tone],
                    )}
                  >
                    {numericValue !== null ? (
                      <NumberTicker value={numericValue} />
                    ) : (
                      value
                    )}
                  </div>
                  {trend && (
                    <span className={cn("text-sm font-bold", trendColor)}>
                      {TrendIcon}
                    </span>
                  )}
                </div>
                {sub && (
                  <div className="text-sm font-medium text-foreground/90">{sub}</div>
                )}
                {hint && (
                  <div className="text-xs text-muted-foreground">{hint}</div>
                )}
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <div
                  className={cn(
                    "flex items-center justify-center rounded-lg transition-transform group-hover:scale-110 group-hover:rotate-3",
                    iconSizeClasses[variant],
                    TONE_ACCENT[tone],
                  )}
                >
                  {icon}
                </div>
                {sparklineData && sparklineData.length >= 2 && (
                  <Sparkline
                    data={sparklineData}
                    tone={TONE_SPARKLINE[tone]}
                    height={variant === "hero" ? 32 : 24}
                    className={cn(variant === "hero" ? "w-20 sm:w-28" : "w-16 sm:w-20")}
                  />
                )}
              </div>
            </div>
          </div>
        </MagicCard>
      </Container>
    </BlurFade>
  );
}
