import Link from "next/link";
import {
  AlertTriangle,
  AlertCircle,
  Info,
  Clock,
  ChevronRight,
  Bell,
  Building2,
  Cpu,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { relativeTime } from "@/lib/api/admin";
import type { RecentAlert } from "@/lib/api/types";

interface AlertsFeedProps {
  items?: RecentAlert[];
}

type Severity = "critical" | "warning" | "info";

const SEV_STYLE: Record<
  Severity,
  {
    row: string;
    iconWrap: string;
    icon: string;
    badge: string;
    label: string;
  }
> = {
  critical: {
    row: "border-l-2 border-l-red-500/70 hover:bg-destructive/5",
    iconWrap: "bg-destructive/50/15 border-destructive/30",
    icon: "text-destructive/80",
    badge: "bg-destructive/50/20 text-destructive/80",
    label: "Critical",
  },
  warning: {
    row: "border-l-2 border-l-amber-500/70 hover:bg-warning/5",
    iconWrap: "bg-warning/50/15 border-warning/30",
    icon: "text-warning/80",
    badge: "bg-warning/50/20 text-warning/80",
    label: "Warning",
  },
  info: {
    row: "border-l-2 border-l-sky-500/70 hover:bg-sky-500/5",
    iconWrap: "bg-sky-500/15 border-sky-500/30",
    icon: "text-sky-400",
    badge: "bg-sky-500/20 text-sky-300",
    label: "Info",
  },
};

const SEV_ICON: Record<Severity, typeof AlertCircle> = {
  critical: AlertCircle,
  warning: AlertTriangle,
  info: Info,
};

/**
 * Human-friendly title for a worker_name / source so admins understand
 * "queue-system" without reading code. Falls back to the raw key.
 */
const SOURCE_LABEL: Record<string, string> = {
  "queue-system": "Queue SLA",
  "pipeline-strategist": "Strategist",
  "reconciliation-daily": "Reconciliation",
  "ads-daily-report": "Ads Daily",
  "meta-daily-report": "Meta Daily",
  "cns-watcher": "CNS Watcher",
  "notification-dispatcher": "Notifications",
  "watchdog-monitor": "Watchdog",
  "system-health-report": "Health Report",
  "briefing-orchestrator-am": "Morning Brief",
  "briefing-orchestrator-pm": "Evening Brief",
  "report-daily": "Daily Report",
  "report-weekly": "Weekly Report",
  "report-monthly": "Monthly Report",
  "strategy-executor": "Strategy Exec",
};

function sourceLabel(name: string | null | undefined): string {
  if (!name) return "system";
  return SOURCE_LABEL[name] ?? name;
}

/**
 * Short, scannable summary of a long alert message.
 * Strips technical noise and keeps the first sentence.
 */
function summarizeMessage(msg: string, maxLen = 90): string {
  if (!msg) return "(no message)";
  // Split on first sentence-ending punctuation
  const m = msg.match(/^[^.!?\n]+/);
  const first = m ? m[0] : msg;
  if (first.length <= maxLen) return first;
  return `${first.slice(0, maxLen).trimEnd()}…`;
}

/** Map a worker_name to an icon so visual signal matches meaning. */
function sourceIcon(name: string | null | undefined) {
  if (!name) return Cpu;
  if (name.includes("queue") || name.includes("strateg")) return Cpu;
  if (name.includes("brief") || name.includes("notif")) return Bell;
  if (name.includes("report") || name.includes("reconcil")) return Clock;
  return Cpu;
}

export function AlertsFeed({ items }: AlertsFeedProps) {
  const list = (items ?? []).slice(0, 5);

  if (list.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-6 text-center">
        <div className="rounded-full bg-success/15 p-2">
          <Info className="size-4 text-success" />
        </div>
        <p className="text-xs font-medium">No recent alerts</p>
        <p className="text-muted-foreground text-xs">
          All clear across monitored sources
        </p>
      </div>
    );
  }

  // Group by source so repeated events collapse into "Strategist · 3 events"
  const groups = new Map<
    string,
    { source: string; level: Severity; items: RecentAlert[]; latest: string }
  >();
  for (const a of list) {
    const source = a.worker_name || "system";
    const level = (a.level || "info") as Severity;
    const existing = groups.get(source);
    if (existing) {
      existing.items.push(a);
      if (
        new Date(a.created_at).getTime() >
        new Date(existing.latest).getTime()
      ) {
        existing.latest = a.created_at;
        existing.level = level;
      }
    } else {
      groups.set(source, { source, level, items: [a], latest: a.created_at });
    }
  }
  // Sort groups by latest activity
  const sortedGroups = Array.from(groups.values())
    .sort(
      (a, b) =>
        new Date(b.latest).getTime() - new Date(a.latest).getTime(),
    )
    .slice(0, 4);

  const totalShown = list.length;
  const totalItems = items?.length ?? 0;

  return (
    <div className="space-y-1">
      {/* Group rows */}
      {sortedGroups.map((g) => {
        const style = SEV_STYLE[g.level] ?? SEV_STYLE.info;
        const Icon = SEV_ICON[g.level] ?? Info;
        const SrcIcon = sourceIcon(g.source);
        const top = g.items[0]; // already sorted by created_at desc server-side
        const count = g.items.length;
        return (
          <Link
            key={g.source}
            href="/admin/alerts"
            className={`group flex items-start gap-2.5 rounded-md border border-border/50 bg-card/40 px-2.5 py-2 transition-colors ${style.row}`}
          >
            {/* Severity icon */}
            <div
              className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border ${style.iconWrap}`}
            >
              <Icon className={`size-3.5 ${style.icon}`} />
            </div>

            {/* Content */}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                  variant="muted"
                  className={`h-4 gap-1 px-1.5 text-[9px] font-bold uppercase ${style.badge}`}
                >
                  {style.label}
                </Badge>
                <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
                  <SrcIcon className="size-2.5" />
                  {sourceLabel(g.source)}
                </span>
                {count > 1 && (
                  <span className="bg-muted text-muted-foreground rounded px-1 py-0 text-[9px] font-bold tabular-nums">
                    ×{count}
                  </span>
                )}
              </div>

              <p
                className="text-foreground line-clamp-2 text-xs font-medium leading-snug"
                title={top.message}
              >
                {summarizeMessage(top.message, 110)}
              </p>

              <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                {top.client_id && (
                  <span className="inline-flex items-center gap-0.5">
                    <Building2 className="size-2.5" />
                    {top.client_id.startsWith("client_")
                      ? `Client ${top.client_id.slice(-4)}`
                      : top.client_id}
                  </span>
                )}
                <span className="inline-flex items-center gap-0.5">
                  <Clock className="size-2.5" />
                  {relativeTime(top.created_at)}
                </span>
              </div>
            </div>

            {/* Action chevron */}
            <ChevronRight className="text-muted-foreground group-hover:text-foreground mt-1 size-3.5 shrink-0 transition-colors" />
          </Link>
        );
      })}

      {/* Footer with count + view-all */}
      <div className="flex items-center justify-between pt-1.5">
        <span className="text-muted-foreground text-xs">
          Showing {totalShown}
          {totalItems > totalShown ? ` of ${totalItems}` : ""} events
        </span>
        <Link
          href="/admin/alerts"
          className="text-foreground hover:text-primary inline-flex items-center gap-0.5 text-xs font-semibold"
        >
          View all <ChevronRight className="size-3" />
        </Link>
      </div>
    </div>
  );
}
