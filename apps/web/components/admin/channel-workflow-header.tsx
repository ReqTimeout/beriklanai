"use client";

import { motion } from "framer-motion";
import { CheckCircle2, Loader2, XCircle, AlertTriangle, Clock, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type ChannelStepStatus = "ok" | "warn" | "bad" | "idle" | "running";

export interface ChannelWorkflowStep {
  /** Step number label (e.g. 1, 2, 3, 4). */
  num: string;
  /** Step name (e.g. COLLECT, ANALYZE). */
  name: string;
  /** Short human description. */
  desc: string;
  /** Cron schedule expression. */
  cron?: string;
  /** Worker or script name. */
  worker?: string;
  /** Last run timestamp (ISO). */
  lastRun?: string | null;
  /** Next run timestamp (ISO). */
  nextRun?: string | null;
  /** Status. */
  status?: ChannelStepStatus;
  /** Optional status note. */
  note?: string;
  /** Optional icon override. */
  icon?: LucideIcon;
}

const STATUS_META: Record<ChannelStepStatus, { label: string; tone: string; Icon: LucideIcon; dot: string; ring: string }> = {
  ok: { label: "OK", tone: "emerald", Icon: CheckCircle2, dot: "bg-emerald-500", ring: "ring-emerald-500/30" },
  running: { label: "Running", tone: "blue", Icon: Loader2, dot: "bg-blue-500", ring: "ring-blue-500/30" },
  warn: { label: "Warn", tone: "amber", Icon: AlertTriangle, dot: "bg-amber-500", ring: "ring-amber-500/30" },
  bad: { label: "Error", tone: "rose", Icon: XCircle, dot: "bg-rose-500", ring: "ring-rose-500/30" },
  idle: { label: "Idle", tone: "slate", Icon: Clock, dot: "bg-slate-400", ring: "ring-slate-300/30" },
};

const TONE_BG: Record<string, string> = {
  emerald: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  blue: "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30",
  amber: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30",
  rose: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30",
  slate: "bg-muted text-muted-foreground border-border",
};

function formatTime(iso?: string | null): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    const now = Date.now();
    const diff = d.getTime() - now;
    const abs = Math.abs(diff);
    const min = Math.floor(abs / 60000);
    if (min < 1) return diff < 0 ? "just now" : "in <1m";
    if (min < 60) return diff < 0 ? `${min}m ago` : `in ${min}m`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return diff < 0 ? `${hr}h ago` : `in ${hr}h`;
    const day = Math.floor(hr / 24);
    return diff < 0 ? `${day}d ago` : `in ${day}d`;
  } catch {
    return "—";
  }
}

/**
 * ChannelWorkflowHeader — visual 4-step workflow header for each channel page.
 * Shows: step name · cron · last run · next run · status.
 */
export function ChannelWorkflowHeader({
  steps,
  className,
}: {
  steps: ChannelWorkflowStep[];
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border bg-card p-3 sm:p-4",
        className,
      )}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => {
          const meta = STATUS_META[s.status ?? "idle"];
          const Icon = s.icon ?? meta.Icon;
          const tone = s.status === "ok" || s.status === "running" || s.status === "warn" || s.status === "bad"
            ? meta.tone
            : "slate";
          return (
            <motion.div
              key={`${s.num}-${s.name}`}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05, duration: 0.25 }}
              className={cn(
                "relative rounded-lg border p-3",
                TONE_BG[tone],
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className={cn("flex size-7 shrink-0 items-center justify-center rounded-md ring-2", meta.ring, TONE_BG[tone])}>
                    <span className="text-xs font-bold">{s.num}</span>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider opacity-80">
                      Step {s.num}
                    </div>
                    <div className="truncate text-sm font-bold">{s.name}</div>
                  </div>
                </div>
                <span
                  className={cn(
                    "flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold",
                    TONE_BG[tone],
                  )}
                  title={s.note ?? meta.label}
                >
                  <span className={cn("size-1.5 rounded-full", meta.dot)} />
                  {meta.label}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] opacity-80">{s.desc}</p>
              <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] opacity-80">
                {s.cron && (
                  <div className="flex flex-col">
                    <span className="opacity-60">Cron</span>
                    <span className="font-mono font-medium">{s.cron}</span>
                  </div>
                )}
                {s.worker && (
                  <div className="flex flex-col">
                    <span className="opacity-60">Worker</span>
                    <span className="truncate font-mono font-medium">{s.worker}</span>
                  </div>
                )}
                <div className="flex flex-col">
                  <span className="opacity-60">Last</span>
                  <span className="font-mono font-medium">{formatTime(s.lastRun)}</span>
                </div>
                <div className="flex flex-col">
                  <span className="opacity-60">Next</span>
                  <span className="font-mono font-medium">{formatTime(s.nextRun)}</span>
                </div>
              </div>
              {s.note && (
                <div className="mt-1.5 truncate text-[10px] italic opacity-70" title={s.note}>
                  {s.note}
                </div>
              )}
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
