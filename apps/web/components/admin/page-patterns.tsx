"use client";

import { ReactNode } from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { NumberTicker } from "@/components/ui/magic/number-ticker";
import { BorderBeam } from "@/components/ui/magic/border-beam";
import { BlurFade } from "@/components/ui/magic/blur-fade";
import { AnimatedGradientText } from "@/components/ui/magic/animated-gradient-text";

/**
 * PageHero — Premium header with gradient text and animated status.
 */
export function PageHero({
  emoji,
  title,
  subtitle,
  status,
  actions,
  tone = "neutral",
  live = false,
  className,
}: {
  emoji?: string;
  title: string;
  subtitle?: string;
  status?: { label: string; tone: "ok" | "warn" | "bad" | "info" | "neutral" };
  actions?: ReactNode;
  tone?: "neutral" | "violet" | "blue" | "emerald" | "amber" | "rose";
  live?: boolean;
  className?: string;
}) {
  const gradientColors = {
    neutral: { from: "#94a3b8", to: "#64748b" },
    violet: { from: "#8b5cf6", to: "#d946ef" },
    blue: { from: "#3b82f6", to: "#6366f1" },
    emerald: { from: "#10b981", to: "#14b8a6" },
    amber: { from: "#f59e0b", to: "#f97316" },
    rose: { from: "#f43f5e", to: "#e11d48" },
  }[tone];

  const statusClass = {
    ok: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/25",
    warn: "bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/25",
    bad: "bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-1 ring-rose-500/25",
    info: "bg-blue-500/12 text-blue-700 dark:text-blue-300 ring-1 ring-blue-500/25",
    neutral: "bg-muted/70 text-muted-foreground ring-1 ring-border/60",
  }[status?.tone ?? "neutral"];

  const dotClass = {
    ok: "bg-emerald-500",
    warn: "bg-amber-500",
    bad: "bg-rose-500",
    info: "bg-blue-500",
    neutral: "bg-muted-foreground",
  }[status?.tone ?? "neutral"];

  const isLiveBadge = live || status?.tone === "ok";

  return (
    <BlurFade delay={0.1} inView>
      <div className={cn("flex flex-wrap items-start justify-between gap-3", className)}>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {emoji && <span className="text-sm">{emoji}</span>}
            <span>OpenClaw Agency OS</span>
          </div>
          <AnimatedGradientText
            colorFrom={gradientColors.from}
            colorTo={gradientColors.to}
            className="text-2xl font-bold tracking-tight sm:text-3xl"
          >
            {title}
          </AnimatedGradientText>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          {status && (
            <div className="mt-1.5 flex items-center gap-2">
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums transition-colors",
                  statusClass,
                )}
              >
                {isLiveBadge && (
                  <span className="relative inline-flex h-2 w-2" aria-hidden>
                    <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-70", dotClass)} />
                    <span className={cn("relative inline-flex h-2 w-2 rounded-full", dotClass)} />
                  </span>
                )}
                {!isLiveBadge && (
                  <span className={cn("size-1.5 rounded-full", dotClass)} />
                )}
                {status.label}
              </span>
            </div>
          )}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
    </BlurFade>
  );
}

/**
 * MetricGrid — Consistent grid for KPI cards.
 */
export function MetricGrid({
  children,
  cols = 4,
  className,
}: {
  children: ReactNode;
  cols?: 2 | 3 | 4 | 5 | 6;
  className?: string;
}) {
  const colsClass = {
    2: "grid-cols-1 sm:grid-cols-2",
    3: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
    4: "grid-cols-2 lg:grid-cols-4",
    5: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5",
    6: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6",
  }[cols];
  return <div className={cn("grid gap-3", colsClass, className)}>{children}</div>;
}

/**
 * MetricCard — Premium KPI card with Magic Card hover effect and animated numbers.
 */
export function MetricCard({
  label,
  value,
  sub,
  hint,
  icon,
  tone = "neutral",
  href,
  trend,
  className,
  animate = false,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: "ok" | "warn" | "bad" | "neutral" | "info";
  href?: string;
  trend?: { value: number; invert?: boolean };
  className?: string;
  animate?: boolean;
}) {
  const toneGradients = {
    ok: { from: "#10b981", to: "#14b8a6" },
    warn: { from: "#f59e0b", to: "#f97316" },
    bad: { from: "#f43f5e", to: "#e11d48" },
    info: { from: "#3b82f6", to: "#6366f1" },
    neutral: { from: "#64748b", to: "#475569" },
  }[tone];

  const valueClass = {
    ok: "text-emerald-600 dark:text-emerald-400",
    warn: "text-amber-600 dark:text-amber-400",
    bad: "text-rose-600 dark:text-rose-400",
    info: "text-blue-600 dark:text-blue-400",
    neutral: "text-foreground",
  }[tone];

  const iconClass = {
    ok: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    warn: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
    bad: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
    info: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
    neutral: "bg-muted text-muted-foreground",
  }[tone];

  const Container = href ? motion.a : motion.div;
  const containerProps = href ? { href } : {};

  // Check if value is a number for NumberTicker
  const numericValue = typeof value === "number" ? value : null;

  return (
    <BlurFade delay={0.05} inView>
      <Container
        {...(containerProps as any)}
        className={cn(
          "group relative block overflow-hidden rounded-xl transition-shadow hover:shadow-md cursor-pointer",
          className,
        )}
      >
        <MagicCard
          gradientFrom={toneGradients.from}
          gradientTo={toneGradients.to}
          className="h-full"
        >
          <div className="p-4 h-full">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {label}
                </div>
                <div className="flex items-baseline gap-2">
                  <div className={cn("text-2xl font-bold tabular-nums tracking-tight", valueClass)}>
                    {animate && numericValue !== null ? (
                      <NumberTicker value={numericValue} />
                    ) : (
                      value
                    )}
                  </div>
                  {trend && (
                    <span
                      className={cn(
                        "text-xs font-bold tabular-nums",
                        (trend.invert ? trend.value < 0 : trend.value > 0)
                          ? "text-emerald-600 dark:text-emerald-400"
                          : trend.value === 0
                            ? "text-muted-foreground"
                            : "text-rose-600 dark:text-rose-400",
                      )}
                    >
                      {trend.value > 0 ? "↑" : trend.value < 0 ? "↓" : "→"} {Math.abs(trend.value).toFixed(1)}%
                    </span>
                  )}
                </div>
                {sub && <div className="text-sm font-medium text-foreground/90">{sub}</div>}
                {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
              </div>
              {icon && (
                <div
                  className={cn(
                    "flex size-10 shrink-0 items-center justify-center rounded-lg transition-transform group-hover:scale-110 group-hover:rotate-3",
                    iconClass,
                  )}
                >
                  {icon}
                </div>
              )}
            </div>
          </div>
        </MagicCard>
      </Container>
    </BlurFade>
  );
}

/**
 * StatusDot — Premium pulse indicator.
 */
export function StatusDot({
  status,
  size = "md",
  label,
  className,
}: {
  status: "ok" | "warn" | "bad" | "info" | "idle";
  size?: "sm" | "md" | "lg";
  label?: string;
  className?: string;
}) {
  const sizeMap = {
    sm: { dot: "size-2", ring: "ring-2", ping: "size-2" },
    md: { dot: "size-2.5", ring: "ring-[3px]", ping: "size-2.5" },
    lg: { dot: "size-3.5", ring: "ring-4", ping: "size-3.5" },
  }[size];

  const colorMap = {
    ok: { dot: "bg-emerald-500", ping: "bg-emerald-500", ring: "ring-emerald-500/25" },
    warn: { dot: "bg-amber-500", ping: "bg-amber-500", ring: "ring-amber-500/25" },
    bad: { dot: "bg-rose-500", ping: "bg-rose-500", ring: "ring-rose-500/25" },
    info: { dot: "bg-blue-500", ping: "bg-blue-500", ring: "ring-blue-500/25" },
    idle: { dot: "bg-slate-400", ping: "bg-slate-400", ring: "ring-slate-400/20" },
  }[status];

  const tooltip = label ?? (
    {
      ok: "Live",
      warn: "Warning",
      bad: "Error",
      info: "Info",
      idle: "Idle",
    } as const
  )[status];

  return (
    <span
      className={cn("relative inline-flex items-center justify-center", className)}
      title={tooltip}
      aria-label={tooltip}
    >
      {status !== "idle" && (
        <span
          aria-hidden
          className={cn(
            "absolute inline-flex animate-ping rounded-full opacity-60",
            sizeMap.ping,
            colorMap.ping,
          )}
          style={{ animationDuration: "1.8s" }}
        />
      )}
      <span
        className={cn(
          "relative inline-flex rounded-full ring-inset",
          sizeMap.dot,
          sizeMap.ring,
          colorMap.dot,
          colorMap.ring,
        )}
      />
    </span>
  );
}

/**
 * SectionCard — Premium section wrapper with BorderBeam on critical sections.
 */
export function SectionCard({
  children,
  title,
  icon,
  critical = false,
  className,
}: {
  children: ReactNode;
  title?: string;
  icon?: ReactNode;
  critical?: boolean;
  className?: string;
}) {
  return (
    <BlurFade delay={0.1} inView>
      <div className={cn("relative overflow-hidden rounded-xl border bg-card", className)}>
        {critical && <BorderBeam size={150} duration={8} colorFrom="#f43f5e" colorTo="#8b5cf6" />}
        {title && (
          <div className="flex items-center gap-2 border-b px-4 py-3">
            {icon && <span className="text-muted-foreground">{icon}</span>}
            <h3 className="text-sm font-semibold">{title}</h3>
          </div>
        )}
        <div className="p-4">{children}</div>
      </div>
    </BlurFade>
  );
}
