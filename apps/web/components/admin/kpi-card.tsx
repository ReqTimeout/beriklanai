import type { ReactNode } from "react";
import { Info } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

/**
 * Semantic tone for a KPI card. Auto-applies a matching accent (icon
 * background) and border color so callers can stay high-level.
 *   - default: slate
 *   - ok:      emerald (success / healthy)
 *   - warn:    amber   (attention needed)
 *   - bad:     red     (failure / critical)
 */
export type KpiTone = "default" | "ok" | "warn" | "bad";

const TONE_ACCENT: Record<KpiTone, string> = {
  default: "bg-slate-500/15",
  ok: "bg-success/50/15",
  warn: "bg-warning/50/15",
  bad: "bg-destructive/50/15",
};

const TONE_BORDER: Record<KpiTone, string> = {
  default: "border-slate-800",
  ok: "border-success/50/40",
  warn: "border-warning/50/40",
  bad: "border-destructive/50/40",
};

/**
 * Shared KPI card for admin dashboards.
 * Renders an icon, label, value, and optional sub-text with consistent spacing.
 *
 * Use `tone` for the common semantic cases (ok/warn/bad). Pass `accent` and/or
 * `className` to override the auto-applied styles for a specific card.
 */
export function KpiCard({
  label,
  value,
  icon,
  tone = "default",
  accent,
  sub,
  info,
  className,
}: {
  label: string;
  value: number | string | ReactNode;
  icon: ReactNode;
  tone?: KpiTone;
  accent?: string;
  sub?: ReactNode;
  info?: string;
  className?: string;
}) {
  const finalAccent = accent ?? TONE_ACCENT[tone];
  const finalClassName = className ?? `border ${TONE_BORDER[tone]}`;
  return (
    <div className={`rounded-xl bg-slate-900/60 p-4 ${finalClassName}`}>
      <div className="flex items-center gap-3">
        <div className={`rounded-lg p-2 ${finalAccent}`}>{icon}</div>
        <div className="flex-1 min-w-0">
          <div className="text-xs uppercase tracking-wide text-slate-400 flex items-center gap-1">
            {label}
            {info && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" className="inline-flex" aria-label={info}>
                    <Info className="size-3 text-slate-500 hover:text-slate-300" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-[220px] text-xs">
                  {info}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
          <div className="text-2xl font-semibold text-slate-100 truncate">{value}</div>
          {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
        </div>
      </div>
    </div>
  );
}