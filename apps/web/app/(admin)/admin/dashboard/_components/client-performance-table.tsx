import Link from "next/link";
import {
  ExternalLink,
  Pause,
  TrendingUp,
  Minus,
  Users,
  Banknote,
  CircleDashed,
  type LucideIcon,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AdminBadge } from "@/components/admin/admin-badge";
import { Button } from "@/components/ui/button";
import { cn, formatIDR } from "@/lib/utils";
import type { ClientRow } from "@/lib/api/types";

interface ClientPerformanceTableProps {
  clients: ClientRow[];
}

type ClientState = "active-with-data" | "active-no-data" | "paused" | "pending";

function classifyClient(c: ClientRow): ClientState {
  if (c.status === "pending") return "pending";
  if (c.adsPaused) return "paused";
  const spend = Number(c.kpi?.spend30d ?? 0);
  const conv = Number(c.kpi?.conversions30d ?? 0);
  if (spend > 0 || conv > 0) return "active-with-data";
  return "active-no-data";
}

const STATE_RANK: Record<ClientState, number> = {
  "active-with-data": 0,
  paused: 1,
  "active-no-data": 2,
  pending: 3,
};

const STATUS_BADGE: Record<
  ClientState,
  { tone: "emerald" | "amber" | "slate" | "rose"; label: string; icon: LucideIcon }
> = {
  "active-with-data": { tone: "emerald", label: "Active", icon: TrendingUp },
  paused: { tone: "amber", label: "Paused", icon: Pause },
  "active-no-data": { tone: "slate", label: "No data yet", icon: CircleDashed },
  pending: { tone: "rose", label: "Belum onboard", icon: CircleDashed },
};

const HEALTH_BADGE: Record<
  string,
  { tone: "emerald" | "amber" | "rose" | "slate"; icon?: LucideIcon }
> = {
  healthy: { tone: "emerald" },
  degraded: { tone: "amber" },
  critical: { tone: "rose" },
  unknown: { tone: "slate" },
};

function healthBucket(score: number): keyof typeof HEALTH_BADGE {
  if (score >= 80) return "healthy";
  if (score >= 50) return "degraded";
  if (score > 0) return "critical";
  return "unknown";
}

export function ClientPerformanceTable({ clients }: ClientPerformanceTableProps) {
  // Sort: data-active first by health DESC, then paused, then no-data
  const list = (clients ?? [])
    .slice()
    .map((c) => ({ c, state: classifyClient(c) }))
    .sort((a, b) => {
      const r = STATE_RANK[a.state] - STATE_RANK[b.state];
      if (r !== 0) return r;
      return (
        Number(b.c.kpi?.businessHealthScore ?? 0) -
        Number(a.c.kpi?.businessHealthScore ?? 0)
      );
    })
    .slice(0, 6)
    .map((x) => x.c);

  const withData = list.filter(
    (c) => classifyClient(c) === "active-with-data",
  ).length;
  const pausedCount = list.filter((c) => classifyClient(c) === "paused").length;
  const noDataCount = list.filter(
    (c) =>
      classifyClient(c) === "active-no-data" ||
      classifyClient(c) === "pending",
  ).length;

  if (list.length === 0) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold">
            Performa Client
          </CardTitle>
          <CardDescription>30 hari terakhir</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground py-8 text-center text-sm">
            No active clients yet.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-base font-semibold">
              Performa Client
            </CardTitle>
            <CardDescription className="mt-0.5">
              {withData} active · {pausedCount} paused · {noDataCount} no data
              data · 30 hari terakhir
            </CardDescription>
          </div>
          <Button asChild variant="ghost" size="sm" className="h-8 gap-1">
            <Link href="/admin/clients">
              Semua client <ExternalLink className="size-3" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-2.5 text-left font-medium">Client</th>
                <th className="px-3 py-2.5 text-left font-medium">Status</th>
                <th className="px-3 py-2.5 text-right font-medium">
                  <Banknote className="ml-auto inline size-3" /> Spend 30d
                </th>
                <th className="px-3 py-2.5 text-right font-medium">
                  <Users className="ml-auto inline size-3" /> Conv
                </th>
                <th className="px-3 py-2.5 text-right font-medium">CPA</th>
                <th className="px-5 py-2.5 text-right font-medium">Health</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => {
                const spend = Number(c.kpi?.spend30d ?? 0);
                const conv = Number(c.kpi?.conversions30d ?? 0);
                const cpa = Number(c.kpi?.cpa30d ?? 0);
                const health = Math.round(
                  Number(c.kpi?.businessHealthScore ?? 0),
                );
                const state = classifyClient(c);
                const hasData = state === "active-with-data";
                const status = STATUS_BADGE[state];
                const StatusIcon = status.icon;
                const bucket = healthBucket(health);
                const healthMeta = HEALTH_BADGE[bucket];
                const HealthIcon = healthMeta.icon ?? Minus;

                return (
                  <tr
                    key={c.clientId}
                    className={cn(
                      "border-b transition-colors last:border-0 hover:bg-muted/40",
                      !hasData && "opacity-60 hover:opacity-100",
                    )}
                  >
                    <td className="px-5 py-3">
                      <Link
                        href={`/admin/clients/${c.clientId}`}
                        className="flex flex-col hover:underline"
                      >
                        <span className="font-medium text-foreground">
                          {c.nama}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {c.domain || c.clientId}
                        </span>
                      </Link>
                    </td>
                    <td className="px-3 py-3">
                      <AdminBadge
                        tone={status.tone}
                        label={status.label}
                        icon={<StatusIcon className="size-3" />}
                      />
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {hasData ? (
                        <span className="font-medium">{formatIDR(spend)}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      {hasData ? (
                        conv.toLocaleString("id-ID")
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-muted-foreground">
                      {cpa > 0 ? formatIDR(cpa) : "—"}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <AdminBadge
                        tone={healthMeta.tone}
                        label={health > 0 ? `${health}` : "—"}
                        icon={<HealthIcon className="size-3" />}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}