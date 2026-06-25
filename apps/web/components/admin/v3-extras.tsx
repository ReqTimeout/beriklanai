"use client";

import { useEffect, useState, useRef, useCallback, type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  X,
  ChevronLeft,
  ChevronRight,
  Sparkles,
} from "lucide-react";

/* ─── 1. OnboardingTour ──────────────────────────────────────── */
interface TourStep {
  target: string;
  title: string;
  description: string;
  emoji?: string;
  position?: "top" | "bottom" | "left" | "right";
}

export function OnboardingTour({
  steps,
  storageKey = "openclaw-tour-v3",
}: {
  steps: TourStep[];
  storageKey?: string;
}) {
  const [active, setActive] = useState(false);
  const [step, setStep] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const seen = localStorage.getItem(storageKey);
    if (!seen) {
      setActive(true);
    }
  }, [storageKey]);

  useEffect(() => {
    if (!active) return;
    const target = document.querySelector(steps[step]?.target || "");
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      setTargetRect(target.getBoundingClientRect());
    }
  }, [active, step, steps]);

  const finish = () => {
    localStorage.setItem(storageKey, "1");
    setActive(false);
    setStep(0);
  };

  if (!active) return null;

  const current = steps[step];
  const pos = current.position || "bottom";
  const tooltipStyle: React.CSSProperties = targetRect
    ? {
        position: "fixed",
        zIndex: 9999,
        left: pos === "left" ? targetRect.left - 320 : pos === "right" ? targetRect.right + 12 : targetRect.left + targetRect.width / 2 - 160,
        top: pos === "top" ? targetRect.top - 180 : pos === "bottom" ? targetRect.bottom + 12 : targetRect.top + targetRect.height / 2 - 80,
        width: 320,
      }
    : { position: "fixed", top: "50%", left: "50%", transform: "translate(-50%, -50%)", zIndex: 9999 };

  return (
    <>
      <div className="fixed inset-0 z-[9998] bg-black/40 backdrop-blur-sm" />
      {targetRect && (
        <motion.div
          className="fixed z-[9999] rounded-lg ring-4 ring-primary/60 ring-offset-2 ring-offset-background pointer-events-none"
          initial={{ opacity: 0 }}
          animate={{
            opacity: 1,
            left: targetRect.left - 8,
            top: targetRect.top - 8,
            width: targetRect.width + 16,
            height: targetRect.height + 16,
          }}
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
        />
      )}
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        style={tooltipStyle}
        className="rounded-xl border-2 border-primary/30 bg-card p-4 shadow-2xl"
      >
        <div className="flex items-start gap-2 mb-2">
          {current.emoji && <span className="text-2xl">{current.emoji}</span>}
          <div className="flex-1">
            <h3 className="font-semibold text-base">{current.title}</h3>
            <p className="text-sm text-muted-foreground mt-1">{current.description}</p>
          </div>
          <button onClick={finish} className="text-muted-foreground hover:text-foreground" aria-label="Tutup tour">
            <X className="size-4" />
          </button>
        </div>
        <div className="flex items-center justify-between mt-3">
          <span className="text-xs text-muted-foreground tabular-nums">
            {step + 1} / {steps.length}
          </span>
          <div className="flex items-center gap-1">
            {step > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setStep(step - 1)}>
                <ChevronLeft className="size-3" /> Back
              </Button>
            )}
            {step < steps.length - 1 ? (
              <Button size="sm" onClick={() => setStep(step + 1)}>
                Lanjut <ChevronRight className="size-3" />
              </Button>
            ) : (
              <Button size="sm" onClick={finish}>
                Selesai ✨
              </Button>
            )}
          </div>
        </div>
      </motion.div>
    </>
  );
}

/* ─── 2. EmptyState (rich) ──────────────────────────────────────── */
export function EmptyState({
  emoji = "📭",
  title,
  description,
  primaryAction,
  secondaryAction,
  helpLink,
  className,
}: {
  emoji?: string;
  title: string;
  description?: string;
  primaryAction?: { label: string; onClick?: () => void; href?: string };
  secondaryAction?: { label: string; onClick?: () => void; href?: string };
  helpLink?: { label: string; href: string };
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn("flex flex-col items-center justify-center text-center py-12 px-6 rounded-xl border-2 border-dashed border-border/60 bg-muted/20", className)}
    >
      <motion.div
        className="text-6xl mb-4"
        animate={{ rotate: [0, -5, 5, -5, 0] }}
        transition={{ duration: 2, repeat: Infinity, repeatDelay: 3 }}
      >
        {emoji}
      </motion.div>
      <h3 className="text-lg font-semibold mb-1">{title}</h3>
      {description && (
        <p className="text-sm text-muted-foreground max-w-md mb-4">{description}</p>
      )}
      <div className="flex items-center gap-2">
        {primaryAction && (
          <Button asChild={!!primaryAction.href} size="sm" onClick={primaryAction.href ? undefined : primaryAction.onClick}>
            {primaryAction.href ? <a href={primaryAction.href}>{primaryAction.label}</a> : primaryAction.label}
          </Button>
        )}
        {secondaryAction && (
          <Button asChild={!!secondaryAction.href} size="sm" variant="outline" onClick={secondaryAction.href ? undefined : secondaryAction.onClick}>
            {secondaryAction.href ? <a href={secondaryAction.href}>{secondaryAction.label}</a> : secondaryAction.label}
          </Button>
        )}
      </div>
      {helpLink && (
        <a href={helpLink.href} className="text-xs text-muted-foreground hover:text-foreground mt-3 underline-offset-2 hover:underline">
          {helpLink.label} →
        </a>
      )}
    </motion.div>
  );
}

/* ─── 3. CelebrationOverlay (confetti) ─────────────────────────── */
let confettiLib: typeof import("canvas-confetti") | null = null;

async function fireConfetti(opts?: { origin?: { x?: number; y?: number } }) {
  if (typeof window === "undefined") return;
  if (!confettiLib) {
    try {
      confettiLib = (await import("canvas-confetti")).default;
    } catch {
      return;
    }
  }
  const origin = opts?.origin || { x: 0.5, y: 0.4 };
  confettiLib({
    particleCount: 120,
    spread: 90,
    origin,
    colors: ["#22c55e", "#3b82f6", "#a855f7", "#f59e0b", "#ec4899"],
  });
}

export function CelebrationOverlay({
  show,
  title = "🎉 Mantap!",
  message,
  onDismiss,
  duration = 3500,
}: {
  show: boolean;
  title?: string;
  message?: string;
  onDismiss?: () => void;
  duration?: number;
}) {
  useEffect(() => {
    if (show) {
      fireConfetti();
      const t = setTimeout(() => onDismiss?.(), duration);
      return () => clearTimeout(t);
    }
  }, [show, duration, onDismiss]);

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0, y: 30, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -30, scale: 0.95 }}
          transition={{ type: "spring", stiffness: 400, damping: 25 }}
          className="fixed bottom-6 right-6 z-50 max-w-sm"
        >
          <Card className="border-2 border-emerald-500/40 bg-gradient-to-br from-emerald-500/10 to-transparent shadow-2xl">
            <CardContent className="p-4 flex items-start gap-3">
              <div className="text-3xl">🎉</div>
              <div className="flex-1">
                <div className="font-semibold">{title}</div>
                {message && <div className="text-sm text-muted-foreground mt-0.5">{message}</div>}
              </div>
              {onDismiss && (
                <button onClick={onDismiss} className="text-muted-foreground hover:text-foreground" aria-label="Tutup">
                  <X className="size-4" />
                </button>
              )}
            </CardContent>
          </Card>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ─── 4. HealthScoreRing (animated SVG) ────────────────────────── */
export function HealthScoreRing({
  score,
  size = 96,
  label = "Health",
  gradient = true,
}: {
  score: number;
  size?: number;
  label?: string;
  gradient?: boolean;
}) {
  const stroke = 8;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (Math.min(score, 100) / 100) * circ;
  const strokeColor = score >= 80 ? "#22c55e" : score >= 60 ? "#eab308" : score >= 40 ? "#f97316" : "#ef4444";
  const emoji = score >= 80 ? "💚" : score >= 60 ? "💛" : score >= 40 ? "🧡" : "❤️";
  const id = `ring-${Math.random().toString(36).slice(2, 8)}`;

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        {gradient && (
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="1" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0.55" />
            </linearGradient>
            <filter id={`${id}-glow`} x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
        )}
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeWidth={stroke} className="text-muted/30" />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={gradient ? `url(#${id})` : strokeColor}
          strokeWidth={stroke}
          strokeLinecap="round"
          filter={gradient ? `url(#${id}-glow)` : undefined}
          initial={{ strokeDashoffset: circ }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 1.2, ease: "easeOut", delay: 0.2 }}
        />
      </svg>
      <div className="absolute flex flex-col items-center">
        <motion.span
          className="text-2xl font-bold tabular-nums leading-none"
          initial={{ opacity: 0, scale: 0.5 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.4, duration: 0.4 }}
        >
          {score}
        </motion.span>
        <span className="text-[10px] text-muted-foreground uppercase tracking-wider mt-0.5">{emoji} {label}</span>
      </div>
    </div>
  );
}

/* ─── 5. MetricCounter (countUp animation) ─────────────────────── */
export function MetricCounter({
  value,
  duration = 800,
  format = (v: number) => Math.round(v).toString(),
  className,
}: {
  value: number;
  duration?: number;
  format?: (v: number) => string;
  className?: string;
}) {
  const [display, setDisplay] = useState(0);
  const ref = useRef<HTMLSpanElement>(null);
  const started = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined" || started.current) return;
    started.current = true;
    const start = performance.now();
    let raf: number;
    const tick = (now: number) => {
      const t = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - t, 3); // easeOutCubic
      setDisplay(value * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
      else setDisplay(value);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);

  return <span ref={ref} className={cn("tabular-nums", className)}>{format(display)}</span>;
}

/* ─── 6. TrendBadge ────────────────────────────────────────────── */
export function TrendBadge({
  value,
  invert = false,
  suffix = "%",
}: {
  value: number;
  invert?: boolean;
  suffix?: string;
}) {
  if (value === 0) {
    return (
      <span className="inline-flex items-center gap-0.5 rounded-full bg-muted px-1.5 py-0.5 text-xs font-semibold text-muted-foreground">
        <Minus className="size-3" /> 0{suffix}
      </span>
    );
  }
  const positive = value > 0;
  const isGood = invert ? !positive : positive;
  const Icon = positive ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-bold tabular-nums",
        isGood ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/15 text-rose-700 dark:text-rose-300",
      )}
    >
      <Icon className="size-3" />
      {Math.abs(value).toFixed(1)}{suffix}
    </span>
  );
}

/* ─── 7. StatusDot (pulse) ─────────────────────────────────────── */
export function StatusDot({
  status,
  size = "md",
}: {
  status: "healthy" | "warning" | "critical" | "idle";
  size?: "sm" | "md" | "lg";
}) {
  const sizeClass = { sm: "size-2", md: "size-2.5", lg: "size-3" };
  const colorClass = {
    healthy: "bg-emerald-500",
    warning: "bg-amber-500",
    critical: "bg-rose-500",
    idle: "bg-slate-400",
  };
  return (
    <span className="relative inline-flex">
      <motion.span
        className={cn("inline-flex rounded-full", sizeClass[size], colorClass[status])}
        animate={status !== "idle" ? { scale: [1, 1.4, 1], opacity: [1, 0.6, 1] } : {}}
        transition={status !== "idle" ? { duration: 1.8, repeat: Infinity } : {}}
      />
      {status !== "idle" && (
        <span className={cn("absolute inline-flex rounded-full opacity-75", sizeClass[size], colorClass[status])} />
      )}
    </span>
  );
}

/* ─── 8. SectionHeader ─────────────────────────────────────────── */
export function SectionHeader({
  title,
  subtitle,
  emoji,
  actions,
  badge,
  className,
}: {
  title: string;
  subtitle?: string;
  emoji?: string;
  actions?: ReactNode;
  badge?: ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn("flex items-start justify-between gap-4 pb-3 border-b border-border/40", className)}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          {emoji && <span className="text-lg">{emoji}</span>}
          <h2 className="text-base sm:text-lg font-semibold tracking-tight truncate">{title}</h2>
          {badge}
        </div>
        {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-1.5 shrink-0">{actions}</div>}
    </motion.div>
  );
}

/* ─── 9. DataBadge (fresh/stale/dead) ──────────────────────────── */
export function DataBadge({
  hoursAgo,
  label,
}: {
  hoursAgo?: number;
  label?: string;
}) {
  const tone = hoursAgo == null ? "idle" : hoursAgo <= 6 ? "healthy" : hoursAgo <= 24 ? "warning" : "critical";
  const text = label || (hoursAgo == null ? "Never" : hoursAgo < 1 ? "Just now" : hoursAgo < 24 ? `${Math.round(hoursAgo)}h ago` : `${Math.round(hoursAgo / 24)}d ago`);
  const emoji = tone === "healthy" ? "🟢" : tone === "warning" ? "🟡" : tone === "critical" ? "🔴" : "⚪";
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted/60 px-2 py-0.5 text-xs font-medium">
      <span>{emoji}</span>
      <span className="tabular-nums">{text}</span>
    </span>
  );
}

/* ─── 10. GradientCard ─────────────────────────────────────────── */
export function GradientCard({
  children,
  variant = "primary",
  hoverable = true,
  className,
}: {
  children: ReactNode;
  variant?: "primary" | "success" | "warning" | "danger" | "info";
  hoverable?: boolean;
  className?: string;
}) {
  const variants = {
    primary: "from-violet-500/10 via-violet-500/5 to-transparent border-violet-500/20 hover:border-violet-500/50",
    success: "from-emerald-500/10 via-emerald-500/5 to-transparent border-emerald-500/20 hover:border-emerald-500/50",
    warning: "from-amber-500/10 via-amber-500/5 to-transparent border-amber-500/20 hover:border-amber-500/50",
    danger: "from-rose-500/10 via-rose-500/5 to-transparent border-rose-500/20 hover:border-rose-500/50",
    info: "from-blue-500/10 via-blue-500/5 to-transparent border-blue-500/20 hover:border-blue-500/50",
  };
  return (
    <motion.div
      whileHover={hoverable ? { y: -2, scale: 1.005 } : {}}
      transition={{ type: "spring", stiffness: 400, damping: 25 }}
      className={cn(
        "relative overflow-hidden rounded-xl border bg-gradient-to-br p-4 transition-colors",
        variants[variant],
        className,
      )}
    >
      <div className="absolute -right-8 -top-8 size-32 rounded-full bg-white/5 blur-2xl" />
      <div className="relative">{children}</div>
    </motion.div>
  );
}

/* ─── 11. LoadingDots ──────────────────────────────────────────── */
export function LoadingDots({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="size-1.5 rounded-full bg-current"
          animate={{ opacity: [0.3, 1, 0.3], y: [0, -3, 0] }}
          transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.15 }}
        />
      ))}
    </span>
  );
}

/* ─── 12. KeyboardKey (visual chip for shortcut hints) ─────────── */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded border border-border/60 bg-muted text-[10px] font-mono font-semibold text-muted-foreground shadow-sm",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/* ─── 13. SparkleIcon (decorative accent) ──────────────────────── */
export function SparkleIcon({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <motion.span
      className={cn("inline-block", className)}
      animate={{ rotate: [0, 360] }}
      transition={{ duration: 8, repeat: Infinity, ease: "linear" }}
    >
      <Sparkles style={{ width: size, height: size }} />
    </motion.span>
  );
}

/* ─── 14. ProgressBarWithLabel ─────────────────────────────────── */
export function ProgressBarWithLabel({
  value,
  max = 100,
  label,
  tone = "primary",
  showValue = true,
}: {
  value: number;
  max?: number;
  label?: string;
  tone?: "primary" | "success" | "warning" | "danger";
  showValue?: boolean;
}) {
  const pct = Math.min((value / max) * 100, 100);
  const toneClass = {
    primary: "bg-primary",
    success: "bg-emerald-500",
    warning: "bg-amber-500",
    danger: "bg-rose-500",
  };
  const autoTone = pct >= 95 ? "danger" : pct >= 80 ? "warning" : pct >= 50 ? "primary" : "success";
  return (
    <div className="space-y-1">
      {(label || showValue) && (
        <div className="flex items-center justify-between text-xs">
          {label && <span className="text-muted-foreground">{label}</span>}
          {showValue && (
            <span className="font-semibold tabular-nums">
              {Math.round(pct)}%
            </span>
          )}
        </div>
      )}
      <div className="h-2 rounded-full bg-muted/50 overflow-hidden">
        <motion.div
          className={cn("h-full rounded-full", toneClass[tone === "primary" ? autoTone : tone])}
          initial={{ width: 0 }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.8, ease: "easeOut" }}
        />
      </div>
    </div>
  );
}
