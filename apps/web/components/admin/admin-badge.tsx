import type { ReactNode } from "react";

/**
 * Tone variants for AdminBadge. Semantic colors that work on dark slate backgrounds.
 */
export type AdminBadgeTone =
  | "emerald"
  | "rose"
  | "red"
  | "amber"
  | "blue"
  | "violet"
  | "purple"
  | "cyan"
  | "slate";

// High-contrast tones for both light + dark backgrounds. Light bg = pastel
// fill with strong 700/800 text; dark bg (auto) = brighter 300 text on
// translucent fill for legibility on slate-900/950 surfaces. Includes a
// subtle diagonal gradient for premium depth (Sentry / Stripe / Linear quality).
const TONE_CLASSES: Record<AdminBadgeTone, string> = {
  emerald:
    "bg-gradient-to-br from-emerald-100 to-emerald-50 text-emerald-800 border-emerald-300/70 dark:from-emerald-500/20 dark:to-emerald-500/5 dark:text-emerald-300 dark:border-emerald-500/30",
  rose:
    "bg-gradient-to-br from-rose-100 to-rose-50 text-rose-800 border-rose-300/70 dark:from-rose-500/20 dark:to-rose-500/5 dark:text-rose-300 dark:border-rose-500/30",
  red:
    "bg-gradient-to-br from-red-100 to-red-50 text-red-800 border-red-300/70 dark:from-red-500/20 dark:to-red-500/5 dark:text-red-300 dark:border-red-500/30",
  amber:
    "bg-gradient-to-br from-amber-100 to-amber-50 text-amber-900 border-amber-400/70 dark:from-amber-500/20 dark:to-amber-500/5 dark:text-amber-300 dark:border-amber-500/30",
  blue:
    "bg-gradient-to-br from-blue-100 to-blue-50 text-blue-800 border-blue-300/70 dark:from-blue-500/20 dark:to-blue-500/5 dark:text-blue-300 dark:border-blue-500/30",
  violet:
    "bg-gradient-to-br from-violet-100 to-violet-50 text-violet-800 border-violet-300/70 dark:from-violet-500/20 dark:to-violet-500/5 dark:text-violet-300 dark:border-violet-500/30",
  purple:
    "bg-gradient-to-br from-purple-100 to-purple-50 text-purple-800 border-purple-300/70 dark:from-purple-500/20 dark:to-purple-500/5 dark:text-purple-300 dark:border-purple-500/30",
  cyan:
    "bg-gradient-to-br from-cyan-100 to-cyan-50 text-cyan-800 border-cyan-300/70 dark:from-cyan-500/20 dark:to-cyan-500/5 dark:text-cyan-300 dark:border-cyan-500/30",
  slate:
    "bg-gradient-to-br from-slate-100 to-slate-50 text-slate-800 border-slate-300/70 dark:from-slate-500/20 dark:to-slate-500/5 dark:text-slate-300 dark:border-slate-500/30",
};

/**
 * Standard badge for admin tables, filters, and detail rows.
 * Use this instead of inline span badges for consistency.
 *
 * Premium look (Sentry / Stripe / Linear quality):
 * - Subtle diagonal gradient gives depth without distracting from content.
 * - Refined micro-typography (10.5px, tight tracking, medium weight).
 * - Inner highlight via box-shadow inset for a soft "chip" appearance.
 */
export function AdminBadge({
  label,
  tone = "slate",
  icon,
  pulse = false,
  className,
}: {
  label: ReactNode;
  tone?: AdminBadgeTone;
  icon?: ReactNode;
  pulse?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-[1px] text-[10.5px] font-medium leading-tight tracking-tight shadow-[inset_0_1px_0_0_rgb(255_255_255_/_0.4)] dark:shadow-[inset_0_1px_0_0_rgb(255_255_255_/_0.06)] ${TONE_CLASSES[tone]} ${pulse ? "animate-pulse" : ""} ${className ?? ""}`}
    >
      {icon}
      {label}
    </span>
  );
}