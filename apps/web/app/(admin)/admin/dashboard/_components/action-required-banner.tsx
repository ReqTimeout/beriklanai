"use client";

import Link from "next/link";
import { AlertCircle, AlertTriangle, Info, X, ChevronRight } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { AdminBadge } from "@/components/admin/admin-badge";

type Severity = "critical" | "warning" | "info";

interface ActionItem {
  id: string;
  severity: Severity;
  title: string;
  count?: number;
  href: string;
  cta: string;
}

const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

const ICON_FOR: Record<Severity, React.ComponentType<{ className?: string }>> = {
  critical: AlertCircle,
  warning: AlertTriangle,
  info: Info,
};

const BADGE_TONE: Record<Severity, "red" | "amber" | "blue"> = {
  critical: "red",
  warning: "amber",
  info: "blue",
};

const BANNER_TONE: Record<
  Severity,
  { border: string; bg: string; iconBg: string; iconText: string }
> = {
  critical: {
    border: "border-destructive/40",
    bg: "bg-destructive/5",
    iconBg: "bg-destructive/15",
    iconText: "text-destructive",
  },
  warning: {
    border: "border-warning/40",
    bg: "bg-warning/5",
    iconBg: "bg-warning/15",
    iconText: "text-warning",
  },
  info: {
    border: "border-info/40",
    bg: "bg-info/5",
    iconBg: "bg-info/15",
    iconText: "text-info",
  },
};

/**
 * "Action Required" banner — top of dashboard.
 * Shows the TOP 3 actionable items sorted by severity.
 * Single CTA per item, dismissible, expanded list when more than 3.
 */
export function ActionRequiredBanner({ items }: { items: ActionItem[] }) {
  const [dismissed, setDismissed] = useState(false);
  const [expanded, setExpanded] = useState(false);

  if (dismissed || !items || items.length === 0) {
    return null;
  }

  const sorted = [...items].sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity],
  );

  const criticalCount = items.filter((i) => i.severity === "critical").length;
  const warningCount = items.filter((i) => i.severity === "warning").length;
  const infoCount = items.filter((i) => i.severity === "info").length;
  const topSeverity = sorted[0].severity;
  const top = BANNER_TONE[topSeverity];
  const TopIcon = ICON_FOR[topSeverity];

  // Show top 3 inline; rest in expanded list
  const visible = sorted.slice(0, 3);
  const overflow = sorted.length - visible.length;

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border",
        top.border,
        top.bg,
      )}
    >
      {/* Header strip */}
      <div className="flex items-center gap-3 px-5 py-3">
        <div
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-lg",
            top.iconBg,
          )}
        >
          <TopIcon className={cn("size-4.5", top.iconText)} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <AdminBadge
              tone={BADGE_TONE[topSeverity]}
              label="Action Required"
              icon={<TopIcon className="size-3" />}
            />
            {criticalCount > 0 && (
              <AdminBadge
                tone="rose"
                label={`${criticalCount} butuh aksi sekarang`}
              />
            )}
            {warningCount > 0 && (
              <AdminBadge
                tone="amber"
                label={`${warningCount} perlu dicek`}
              />
            )}
            {infoCount > 0 && (
              <AdminBadge tone="blue" label={`${infoCount} info`} />
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="Dismiss banner"
        >
          <X className="size-4" />
        </button>
      </div>

      {/* Items list (max 3 visible) */}
      <ul className="divide-y divide-border/40 border-t border-border/40">
        {visible.map((item) => {
          const Icon = ICON_FOR[item.severity];
          const tone = BANNER_TONE[item.severity];
          return (
            <li
              key={item.id}
              className="flex items-center gap-3 px-5 py-2.5"
            >
              <Icon className={cn("size-4 shrink-0", tone.iconText)} />
              <span className="flex-1 truncate text-sm font-medium">
                {item.title}
                {item.count !== undefined && item.count > 0 && (
                  <span className="text-muted-foreground ml-1.5 text-xs">
                    ({item.count})
                  </span>
                )}
              </span>
              <Link
                href={item.href}
                className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-foreground/5 px-2.5 py-1 text-xs font-semibold transition-colors hover:bg-foreground/10"
              >
                {item.cta} <ChevronRight className="size-3" />
              </Link>
            </li>
          );
        })}
        {overflow > 0 && (
          <li className="px-5 py-2">
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              {expanded
                ? "Sembunyikan"
                : `Lihat ${overflow} item lainnya →`}
            </button>
          </li>
        )}
      </ul>

      {/* Expanded overflow */}
      {expanded && overflow > 0 && (
        <ul className="divide-y divide-border/40 border-t border-border/40 bg-muted/30">
          {sorted.slice(3).map((item) => {
            const Icon = ICON_FOR[item.severity];
            const tone = BANNER_TONE[item.severity];
            return (
              <li
                key={item.id}
                className="flex items-center gap-3 px-5 py-2 text-xs"
              >
                <Icon className={cn("size-3.5 shrink-0", tone.iconText)} />
                <span className="flex-1 truncate text-muted-foreground">
                  {item.title}
                </span>
                <Link
                  href={item.href}
                  className="shrink-0 text-xs font-medium hover:underline"
                >
                  {item.cta} →
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}