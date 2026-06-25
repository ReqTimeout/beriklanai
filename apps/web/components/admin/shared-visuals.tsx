"use client";

import { useState, useEffect, useCallback } from "react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useModalKeyboard } from "@/lib/hooks/use-modal-keyboard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { AdminBadge, type AdminBadgeTone } from "./admin-badge";
import { Sparkline, type SparklineTone } from "@/components/ui/sparkline";
import { motion, AnimatePresence } from "framer-motion";
import {
  AlertCircle,
  Activity,
  CheckCircle2,
  XCircle,
  Play,
  RefreshCw,
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  AlertTriangle,
  X,
  Info,
} from "lucide-react";

/* ─── FunnelVisual ──────────────────────────────────────────────── */
export interface FunnelStep {
  label: string;
  count: number;
  emoji?: string;
  color?: string;
}

export function FunnelVisual({ steps, className }: { steps: FunnelStep[]; className?: string }) {
  const maxCount = Math.max(...steps.map((s) => s.count), 1);
  return (
    <div className={cn("space-y-2", className)}>
      {steps.map((step, i) => {
        const widthPct = Math.max((step.count / maxCount) * 100, 4);
        const isLast = i === steps.length - 1;
        const colors = ["bg-primary/80", "bg-blue-500/70", "bg-warning/50/70", "bg-rose-500/70", "bg-success/50/70"];
        return (
          <motion.div
            key={step.label}
            className="flex items-center gap-3"
            initial={{ opacity: 0, x: -12 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: i * 0.08, duration: 0.3 }}
          >
            <div className="w-28 shrink-0 text-right text-xs text-muted-foreground">
              {step.emoji} {step.label}
            </div>
            <div className="relative flex-1">
              <div className="h-8 rounded-md bg-muted/40 overflow-hidden">
                <motion.div
                  className={cn("h-full rounded-md flex items-center px-2", colors[i % colors.length])}
                  initial={{ width: 0 }}
                  animate={{ width: `${widthPct}%` }}
                  transition={{ delay: i * 0.08 + 0.2, duration: 0.5, ease: "easeOut" }}
                >
                  <span className="text-xs font-bold text-white tabular-nums">{step.count}</span>
                </motion.div>
              </div>
            </div>
            {!isLast && <ArrowRight className="size-3 text-muted-foreground/50 rotate-90" />}
          </motion.div>
        );
      })}
    </div>
  );
}

/* ─── ImpactText ────────────────────────────────────────────────── */
export function ImpactText({ children, severity }: { children: ReactNode; severity?: "critical" | "warning" | "info" }) {
  const toneClass = {
    critical: "text-rose-600 dark:text-rose-400 bg-rose-500/5 border-rose-500/20",
    warning: "text-warning dark:text-warning/80 bg-warning/5 border-warning/20",
    info: "text-blue-600 dark:text-blue-400 bg-blue-500/5 border-blue-500/20",
  };
  const icon = severity === "critical" ? <XCircle className="size-3 shrink-0" /> : severity === "warning" ? <AlertCircle className="size-3 shrink-0" /> : <Activity className="size-3 shrink-0" />;
  return (
    <div className={cn("inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium", toneClass[severity || "info"])}>
      {icon}
      <span className="text-foreground/80">Dampak:</span>
      <span>{children}</span>
    </div>
  );
}

/* ─── ContextualAction ──────────────────────────────────────────── */
interface ActionDef {
  label: string;
  icon?: "play" | "refresh" | "link" | "check";
  variant?: "default" | "outline" | "ghost" | "destructive";
  href?: string;
  onClick?: () => void;
  busy?: boolean;
}

export function ContextualAction({ actions }: { actions: ActionDef[] }) {
  const iconMap = { play: Play, refresh: RefreshCw, link: ArrowRight, check: CheckCircle2 };
  return (
    <div className="flex items-center gap-1 flex-wrap">
      {actions.map((act, i) => {
        const Icon = act.icon ? iconMap[act.icon] : null;
        const content = (
          <>
            {Icon && (act.busy ? <RefreshCw className="size-3 animate-spin" /> : <Icon className="size-3" />)}
            <span className="hidden sm:inline">{act.label}</span>
          </>
        );
        if (act.href) {
          return (
            <Button key={i} asChild size="sm" variant={act.variant || "default"} className="h-7 gap-1 text-xs font-semibold">
              <a href={act.href}>{content}</a>
            </Button>
          );
        }
        return (
          <Button key={i} size="sm" variant={act.variant || "default"} onClick={act.onClick} disabled={act.busy} className="h-7 gap-1 text-xs font-semibold">
            {content}
          </Button>
        );
      })}
    </div>
  );
}

/* ─── HealthPulse ───────────────────────────────────────────────── */
export function HealthPulse({ status, size = "md" }: { status: "healthy" | "warning" | "critical" | "dead"; size?: "sm" | "md" | "lg" }) {
  const sizeClass = { sm: "size-2", md: "size-2.5", lg: "size-3" };
  const colorClass = {
    healthy: "bg-success/50 shadow-emerald-500/50",
    warning: "bg-warning/50 shadow-amber-500/50",
    critical: "bg-rose-500 shadow-rose-500/50",
    dead: "bg-slate-400",
  };
  const animateClass = {
    healthy: "animate-pulse",
    warning: "animate-pulse",
    critical: "animate-ping",
    dead: "",
  };
  return (
    <span className="relative inline-flex">
      <span className={cn("inline-flex rounded-full shadow-sm", sizeClass[size], colorClass[status], animateClass[status])} />
    </span>
  );
}

/* ─── ApprovalCard ──────────────────────────────────────────────── */
export interface ApprovalCardProps {
  title: string;
  client?: string;
  division?: string;
  riskLevel?: "LOW" | "MEDIUM" | "HIGH";
  ageHours?: number;
  summary: string;
  impact?: string;
  onApprove?: () => void;
  onReject?: () => void;
  onDetail?: () => void;
  busy?: boolean;
}

export function ApprovalCard({ title, client, division, riskLevel, ageHours, summary, impact, onApprove, onReject, onDetail, busy }: ApprovalCardProps) {
  const riskTone: AdminBadgeTone = riskLevel === "HIGH" ? "red" : riskLevel === "MEDIUM" ? "amber" : "emerald";
  const ageTone = (ageHours || 0) > 168 ? "red" : (ageHours || 0) > 72 ? "amber" : "slate";
  const ageLabel = (ageHours || 0) > 24 ? `${Math.round((ageHours || 0) / 24)}d` : `${ageHours || 0}h`;
  return (
    <motion.div
      whileHover={{ scale: 1.008, y: -2 }}
      transition={{ type: "spring", stiffness: 400, damping: 25 }}
    >
      <Card className="overflow-hidden transition-all hover:shadow-lg hover:shadow-black/5 border-border/60 hover:border-foreground/20">
        <CardContent className="p-4">
          <div className="flex items-start justify-between gap-3 mb-2">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                {riskLevel && <AdminBadge label={riskLevel} tone={riskTone} className="text-xs font-bold" />}
                <span className="font-semibold text-sm truncate">{title}</span>
              </div>
              <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
                {client && <span>👤 {client}</span>}
                {division && <span>· {division}</span>}
                {ageHours != null && <span>· <span className={cn("font-medium", ageTone === "red" && "text-rose-500", ageTone === "amber" && "text-warning")}>⏰ {ageLabel} old</span></span>}
              </div>
            </div>
          </div>
          <p className="text-sm text-foreground/80 leading-snug mb-2 line-clamp-2">{summary}</p>
          {impact && <ImpactText severity={riskLevel === "HIGH" ? "critical" : "warning"}>{impact}</ImpactText>}
          <div className="flex items-center gap-1 mt-3">
            {onApprove && (
              <motion.div whileTap={{ scale: 0.95 }}>
                <Button size="sm" variant="default" onClick={onApprove} disabled={busy} className="h-7 gap-1 text-xs font-semibold bg-success hover:bg-success/90">
                  <CheckCircle2 className="size-3" /> Approve
                </Button>
              </motion.div>
            )}
            {onReject && (
              <motion.div whileTap={{ scale: 0.95 }}>
                <Button size="sm" variant="outline" onClick={onReject} disabled={busy} className="h-7 gap-1 text-xs font-semibold text-rose-600 border-rose-300 hover:bg-rose-50 dark:border-rose-800 dark:hover:bg-rose-950">
                  <XCircle className="size-3" /> Reject
                </Button>
              </motion.div>
            )}
            {onDetail && (
              <motion.div whileTap={{ scale: 0.95 }}>
                <Button size="sm" variant="ghost" onClick={onDetail} className="h-7 gap-1 text-xs">
                  Detail
                </Button>
              </motion.div>
            )}
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}

/* ─── ClientHealthScore ─────────────────────────────────────────── */
export function ClientHealthScore({ score, size = "md" }: { score: number; size?: "sm" | "md" | "lg" }) {
  const dim = { sm: 32, md: 44, lg: 56 };
  const stroke = { sm: 3, md: 4, lg: 5 };
  const d = dim[size];
  const s = stroke[size];
  const r = (d - s) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (Math.min(score, 100) / 100) * circ;
  const color = score >= 80 ? "#22c55e" : score >= 60 ? "#eab308" : score >= 40 ? "#f97316" : "#ef4444";
  const emoji = score >= 80 ? "💚" : score >= 60 ? "💛" : score >= 40 ? "🧡" : "❤️";
  return (
    <motion.div
      className="relative inline-flex items-center justify-center"
      style={{ width: d, height: d }}
      whileHover={{ scale: 1.1, rotate: 5 }}
      transition={{ type: "spring", stiffness: 300 }}
    >
      <svg width={d} height={d} className="-rotate-90">
        <circle cx={d / 2} cy={d / 2} r={r} fill="none" stroke="currentColor" strokeWidth={s} className="text-muted/30" />
        <motion.circle
          cx={d / 2}
          cy={d / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={s}
          strokeDasharray={circ}
          strokeLinecap="round"
          initial={{ strokeDashoffset: circ }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 1, ease: "easeOut", delay: 0.3 }}
        />
      </svg>
      <span className="absolute text-xs font-bold tabular-nums" style={{ fontSize: size === "sm" ? 9 : size === "lg" ? 14 : 11 }}>
        {size !== "sm" && emoji}{score}
      </span>
    </motion.div>
  );
}

/* ─── PipelineStep ──────────────────────────────────────────────── */
export function PipelineStep({ steps }: { steps: { label: string; count: number; emoji?: string }[] }) {
  return (
    <div className="flex items-center gap-1 overflow-x-auto pb-1">
      {steps.map((step, i) => (
        <motion.div
          key={step.label}
          className="flex items-center gap-1 shrink-0"
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: i * 0.1, duration: 0.3 }}
        >
          <div className="flex flex-col items-center gap-0.5 min-w-16">
            <motion.div
              className="flex items-center gap-1 rounded-lg border bg-card px-2.5 py-1.5"
              whileHover={{ scale: 1.05, y: -2 }}
              transition={{ type: "spring", stiffness: 400 }}
            >
              <span className="text-sm">{step.emoji}</span>
              <span className="text-xs font-semibold tabular-nums">{step.count}</span>
            </motion.div>
            <span className="text-xs text-muted-foreground whitespace-nowrap">{step.label}</span>
          </div>
          {i < steps.length - 1 && <ArrowRight className="size-3 text-muted-foreground/40 shrink-0" />}
        </motion.div>
      ))}
    </div>
  );
}

/* ─── TrendSparkline ───────────────────────────────────────────── */
export interface TrendSparklineProps {
  data: number[];
  tone?: SparklineTone;
  height?: number;
  className?: string;
}

export function TrendSparkline({ data, tone, height = 32, className }: TrendSparklineProps) {
  const autoTone: SparklineTone = tone ?? (() => {
    if (data.length < 2) return "neutral";
    const last = data[data.length - 1];
    const prev = data[data.length - 2];
    if (last > prev) return "ok";
    if (last < prev) return "bad";
    return "neutral";
  })();
  return <Sparkline data={data} tone={autoTone} height={height} className={className} />;
}

/* ─── TrendIndicator ───────────────────────────────────────────── */
export function TrendIndicator({ value, invert = false }: { value: number; invert?: boolean }) {
  if (value === 0) return <Minus className="size-3 text-muted-foreground" />;
  const positive = value > 0;
  const isGood = invert ? !positive : positive;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs font-semibold tabular-nums", isGood ? "text-success dark:text-success/80" : "text-rose-600 dark:text-rose-400")}>
      {positive ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

/* ─── QuotaBar ─────────────────────────────────────────────────── */
export interface QuotaBarProps {
  used: number;
  total: number;
  label?: string;
  className?: string;
}

export function QuotaBar({ used, total, label, className }: QuotaBarProps) {
  const pct = total > 0 ? Math.min((used / total) * 100, 100) : 0;
  const tone = pct >= 95 ? "bg-rose-500" : pct >= 80 ? "bg-warning/50" : "bg-success/50";
  return (
    <div className={cn("space-y-1", className)}>
      {label && <div className="text-xs font-medium text-muted-foreground">{label}</div>}
      <div className="flex items-center gap-2">
        <div className="flex-1 h-2 rounded-full bg-muted/50 overflow-hidden">
          <motion.div
            className={cn("h-full rounded-full", tone)}
            initial={{ width: 0 }}
            animate={{ width: `${pct}%` }}
            transition={{ duration: 0.8, ease: "easeOut", delay: 0.2 }}
          />
        </div>
        <span className="text-xs tabular-nums text-muted-foreground shrink-0">
          {used.toLocaleString()}/{total.toLocaleString()}
        </span>
      </div>
    </div>
  );
}

/* ─── ServiceConnectivityGrid ──────────────────────────────────── */
export interface ServiceStatus {
  name: string;
  icon: string;
  status: "connected" | "disconnected" | "expiring" | "unknown";
  lastSync?: string;
}

export function ServiceConnectivityGrid({ services, className }: { services: ServiceStatus[]; className?: string }) {
  const statusMap = {
    connected: { emoji: "✅", tone: "text-success dark:text-success/80" },
    disconnected: { emoji: "❌", tone: "text-rose-600 dark:text-rose-400" },
    expiring: { emoji: "⚠️", tone: "text-warning dark:text-warning/80" },
    unknown: { emoji: "⚪", tone: "text-muted-foreground" },
  };
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      {services.map((svc, i) => {
        const s = statusMap[svc.status];
        return (
          <motion.div
            key={svc.name}
            className="flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1.5"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: i * 0.05, duration: 0.2 }}
            whileHover={{ scale: 1.05, y: -1 }}
          >
            <span className="text-sm">{svc.icon}</span>
            <span className="text-xs font-medium">{svc.name}</span>
            <span className={cn("text-xs", s.tone)}>{s.emoji}</span>
            {svc.lastSync && <span className="text-xs text-muted-foreground">· {svc.lastSync}</span>}
          </motion.div>
        );
      })}
    </div>
  );
}

/* ─── DataFreshnessGrid ────────────────────────────────────────── */
export interface FreshnessEntry {
  service: string;
  icon: string;
  lastSync?: string;
  hoursAgo?: number;
}

export function DataFreshnessGrid({ entries, className }: { entries: FreshnessEntry[]; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      {entries.map((e, i) => {
        const hours = e.hoursAgo ?? (e.lastSync ? NaN : 999);
        const dotTone = isNaN(hours) ? "bg-slate-400" : hours <= 6 ? "bg-success/50" : hours <= 24 ? "bg-warning/50" : "bg-rose-500";
        const label = isNaN(hours) ? "Never" : hours < 1 ? "Just now" : hours < 24 ? `${Math.round(hours)}h ago` : `${Math.round(hours / 24)}d ago`;
        return (
          <motion.div
            key={e.service}
            className="flex items-center gap-2 text-xs"
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: i * 0.05, duration: 0.2 }}
          >
            <motion.span
              className={cn("size-2 rounded-full shrink-0", dotTone)}
              animate={hours <= 6 ? { scale: [1, 1.3, 1] } : {}}
              transition={{ repeat: Infinity, duration: 2 }}
            />
            <span className="text-sm shrink-0">{e.icon}</span>
            <span className="font-medium flex-1">{e.service}</span>
            <span className="text-muted-foreground tabular-nums">{e.lastSync ?? label}</span>
          </motion.div>
        );
      })}
    </div>
  );
}

/* ─── ConfirmationDialog ───────────────────────────────────────── */
export interface ConfirmationDialogProps {
  trigger: ReactNode;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  countdownSeconds?: number;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmationDialog({ trigger, title, description, confirmLabel = "Confirm", cancelLabel = "Cancel", destructive = false, countdownSeconds = 0, onConfirm }: ConfirmationDialogProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [countdown, setCountdown] = useState(countdownSeconds);

  useEffect(() => {
    if (!open || countdownSeconds <= 0) return;
    setCountdown(countdownSeconds);
    const timer = setInterval(() => {
      setCountdown((c) => {
        if (c <= 1) { clearInterval(timer); return 0; }
        return c - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [open, countdownSeconds]);

  const handleConfirm = useCallback(async () => {
    setBusy(true);
    try { await onConfirm(); setOpen(false); } finally { setBusy(false); }
  }, [onConfirm]);

  const closeDialog = useCallback(() => setOpen(false), []);
  const modalRef = useModalKeyboard(open, closeDialog);

  return (
    <>
      <span onClick={() => { setOpen(true); setCountdown(countdownSeconds); }} className="inline-block">{trigger}</span>
      {open && (
        <div ref={modalRef} role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={() => !busy && setOpen(false)}>
          <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              {destructive && (
                <div className="rounded-full border border-rose-500/30 bg-rose-500/10 p-2">
                  <AlertTriangle size={18} className="text-rose-500" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <h2 className="text-base font-semibold">{title}</h2>
                {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>{cancelLabel}</Button>
              <Button onClick={handleConfirm} disabled={busy || countdown > 0} className={destructive ? "bg-rose-600 hover:bg-rose-700 text-white" : undefined}>
                {busy ? "Memproses..." : countdown > 0 ? `${confirmLabel} (${countdown})` : confirmLabel}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ─── ToastNotification ────────────────────────────────────────── */
export type ToastType = "success" | "error" | "warning" | "info";

export interface ToastMessage {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
  duration?: number;
}

const TOAST_TONE: Record<ToastType, { bg: string; border: string; icon: typeof CheckCircle2 }> = {
  success: { bg: "bg-success/50/10 border-success/30", border: "border-success/50/30", icon: CheckCircle2 },
  error: { bg: "bg-rose-500/10 border-rose-500/30", border: "border-rose-500/30", icon: XCircle },
  warning: { bg: "bg-warning/50/10 border-warning/30", border: "border-warning/50/30", icon: AlertCircle },
  info: { bg: "bg-blue-500/10 border-blue-500/30", border: "border-blue-500/30", icon: Info },
};

const TOAST_ICON_COLOR: Record<ToastType, string> = {
  success: "text-success",
  error: "text-rose-500",
  warning: "text-warning",
  info: "text-blue-500",
};

export function ToastContainer({ toasts, onDismiss }: { toasts: ToastMessage[]; onDismiss: (id: string) => void }) {
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-80">
      {toasts.map((t) => {
        const tone = TOAST_TONE[t.type];
        const Icon = tone.icon;
        return (
          <div key={t.id} className={cn("flex items-start gap-3 rounded-lg border p-3 shadow-lg backdrop-blur-sm animate-in slide-in-from-right", tone.bg)}>
            <Icon className={cn("size-4 shrink-0 mt-0.5", TOAST_ICON_COLOR[t.type])} />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium">{t.title}</div>
              {t.description && <div className="text-xs text-muted-foreground mt-0.5">{t.description}</div>}
            </div>
            <button onClick={() => onDismiss(t.id)} className="shrink-0 text-muted-foreground hover:text-foreground"><X className="size-3.5" /></button>
          </div>
        );
      })}
    </div>
  );
}

export function useToast() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const addToast = useCallback((type: ToastType, title: string, description?: string, duration = 4000) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, title, description, duration }]);
    if (duration > 0) setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), duration);
    return id;
  }, []);
  const dismissToast = useCallback((id: string) => setToasts((prev) => prev.filter((t) => t.id !== id)), []);
  return { toasts, addToast, dismissToast };
}

/* ─── AgeBadge ─────────────────────────────────────────────────── */
export function AgeBadge({ hours }: { hours: number }) {
  const tone: AdminBadgeTone = hours > 168 ? "red" : hours > 72 ? "amber" : hours > 24 ? "amber" : "emerald";
  const label = hours > 24 ? `${Math.round(hours / 24)}d` : `${Math.round(hours)}h`;
  const emoji = hours > 168 ? "🔴🔴" : hours > 72 ? "🔴" : hours > 24 ? "🟡" : "🟢";
  return <AdminBadge label={`${emoji} ${label}`} tone={tone} className="text-xs" />;
}
