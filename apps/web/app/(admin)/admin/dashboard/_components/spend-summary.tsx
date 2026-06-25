import {
  TrendingUp,
  Banknote,
  Target,
  Users,
  Pause,
  AlertTriangle,
  Activity,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  LineChart,
  type LineChartPoint,
  type LineChartSeries,
} from "@/components/ui/line-chart";
import type { ClientRow, ChartPoint } from "@/lib/api/types";

interface SpendSummaryProps {
  clients: ClientRow[];
  chart: ChartPoint[];
}

function formatIDR(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "Rp 0";
  return "Rp " + Math.round(n).toLocaleString("en-US").replace(/,/g, ".");
}

/**
 * Compute a percent delta between two periods, returning a friendly label
 * (or null) when the result would be misleading — e.g. zero baseline
 * produces +Infinity, or one period has no data at all.
 */
function safeDelta(
  current: number | undefined,
  previous: number | undefined,
): { percent: number | null; label: string | null; arrow: "up" | "down" | "flat" } {
  const c = Number(current ?? 0);
  const p = Number(previous ?? 0);
  if (c === 0 && p === 0) {
    return { percent: null, label: "no data", arrow: "flat" };
  }
  if (p === 0) {
    // first period has no data → percent is infinite
    return { percent: null, label: "first period", arrow: "up" };
  }
  const delta = ((c - p) / p) * 100;
  if (!Number.isFinite(delta)) {
    return { percent: null, label: "—", arrow: "flat" };
  }
  if (Math.abs(delta) < 0.5) {
    return { percent: 0, label: "no change", arrow: "flat" };
  }
  return {
    percent: Math.round(delta),
    label: null,
    arrow: delta > 0 ? "up" : "down",
  };
}

function DeltaPill({
  current,
  previous,
  invertGood = false, // for spend: down is good; for conversions: up is good
  className,
}: {
  current: number | undefined;
  previous: number | undefined;
  invertGood?: boolean;
  className?: string;
}) {
  const d = safeDelta(current, previous);
  if (d.percent === null) {
    return (
      <span
        className={`text-muted-foreground inline-flex items-center gap-0.5 text-xs ${className ?? ""}`}
      >
        <Minus className="size-3" />
        {d.label}
      </span>
    );
  }
  const isUp = d.arrow === "up";
  const isPositive = invertGood ? !isUp : isUp;
  const tone = isPositive
    ? "text-success/80 bg-success/15"
    : "text-destructive/80 bg-destructive/15";
  const Icon = isUp ? ArrowUpRight : d.arrow === "down" ? ArrowDownRight : Minus;
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded px-1 py-0 text-xs font-bold tabular-nums ${tone} ${className ?? ""}`}
    >
      <Icon className="size-2.5" />
      {isUp ? "+" : ""}
      {d.percent}%
    </span>
  );
}

export function SpendSummary({ clients, chart }: SpendSummaryProps) {
  const totalSpend = clients.reduce(
    (s, c) => s + Number(c.kpi?.spend30d ?? 0),
    0,
  );
  const totalConv = clients.reduce(
    (s, c) => s + Number(c.kpi?.conversions30d ?? 0),
    0,
  );
  const cpas = clients
    .map((c) => c.kpi?.cpa30d)
    .filter((v): v is number => v != null && v > 0);
  const avgCpa =
    cpas.length > 0 ? cpas.reduce((s, n) => s + n, 0) / cpas.length : 0;
  const activeAds = clients.filter(
    (c) => c.status === "active" && !c.adsPaused,
  ).length;
  const pausedAds = clients.filter((c) => c.adsPaused).length;

  const lastChart = chart[chart.length - 1];
  const firstChart = chart[0];
  const secondLastChart = chart.length > 1 ? chart[chart.length - 2] : null;

  // If the last vs first delta looks wild (>500%), use last vs previous month
  // to give a more honest "recent trend" reading. Fall back to a label.
  const lastVsFirst = safeDelta(lastChart?.spend, firstChart?.spend);
  const lastVsPrev = safeDelta(lastChart?.spend, secondLastChart?.spend);
  const usePrior =
    lastVsFirst.percent !== null && Math.abs(lastVsFirst.percent) > 500;
  const spendDeltaPct = usePrior
    ? lastVsPrev.percent
    : lastVsFirst.percent;
  const spendDeltaLabel = usePrior ? "vs last month" : "vs first period";

  const convLastVsFirst = safeDelta(lastChart?.conversions, firstChart?.conversions);
  const convLastVsPrev = safeDelta(
    lastChart?.conversions,
    secondLastChart?.conversions,
  );
  const usePriorConv =
    convLastVsFirst.percent !== null && Math.abs(convLastVsFirst.percent) > 500;
  const convDeltaPct = usePriorConv ? convLastVsPrev.percent : convLastVsFirst.percent;
  const convDeltaLabel = usePriorConv ? "vs last month" : "vs first period";

  const series: LineChartSeries[] = [
    {
      dataKey: "spend",
      label: "Spend (IDR)",
      color: "oklch(0.65 0.22 264)",
      yAxisId: "left",
      format: "currency-idr",
    },
    {
      dataKey: "conversions",
      label: "Conversions",
      color: "oklch(0.7 0.18 162)",
      yAxisId: "right",
      format: "number",
    },
  ];

  // Has at least one data point with a real value
  const hasChartData =
    chart.length > 0 &&
    chart.some((p) => Number(p.spend ?? 0) > 0 || Number(p.conversions ?? 0) > 0);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-sm font-semibold">
              Spend &amp; Conversions Trend
            </CardTitle>
            <CardDescription>
              {clients.length} clients · {activeAds} active campaigns · {pausedAds}{" "}
              paused
            </CardDescription>
          </div>
          <TrendingUp className="text-muted-foreground h-4 w-4" />
        </div>
      </CardHeader>
      <CardContent>
        {/* KPI row */}
        <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
          <Kpi
            icon={Banknote}
            label="Total spend (30d)"
            value={formatIDR(totalSpend)}
            sub={
              lastChart
                ? `latest period: ${formatIDR(lastChart.spend)}`
                : "no chart data"
            }
          />
          <Kpi
            icon={Target}
            label="Conversions (30d)"
            value={totalConv.toLocaleString("id-ID")}
            sub={
              avgCpa > 0
                ? `avg CPA ${formatIDR(avgCpa)}`
                : "no CPA yet"
            }
          />
          <Kpi
            icon={Users}
            label="Active ads"
            value={`${activeAds}`}
            sub={
              pausedAds > 0 ? (
                <span className="inline-flex items-center gap-1">
                  <Pause className="h-3 w-3" /> {pausedAds} paused
                </span>
              ) : (
                "all running"
              )
            }
            positive={pausedAds === 0}
          />
          <Kpi
            icon={Activity}
            label="Period trend"
            value={
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-muted-foreground text-xs">Spend</span>
                  <DeltaPill
                    current={lastChart?.spend}
                    previous={usePrior ? secondLastChart?.spend : firstChart?.spend}
                    invertGood
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-muted-foreground text-xs">Conv</span>
                  <DeltaPill
                    current={lastChart?.conversions}
                    previous={
                      usePriorConv ? secondLastChart?.conversions : firstChart?.conversions
                    }
                  />
                </div>
              </div>
            }
            sub={
              chart.length > 0
                ? `${chart.length}-month window · ${spendDeltaLabel}`
                : undefined
            }
            positive={
              (spendDeltaPct === null || spendDeltaPct <= 0) &&
              (convDeltaPct === null || convDeltaPct >= 0)
            }
          />
        </div>

        {/* Line chart */}
        {hasChartData ? (
          <div className="mt-4 rounded-lg border bg-muted/10 p-3">
            <LineChart
              data={chart as unknown as LineChartPoint[]}
              series={series}
              height={240}
              yLeftLabel="Spend (IDR)"
              yRightLabel="Conversions"
            />
          </div>
        ) : (
          <div className="text-muted-foreground mt-4 flex flex-col items-center gap-2 rounded-lg border border-dashed py-8 text-xs">
            <AlertTriangle className="size-5" />
            <span>No spend data available yet</span>
          </div>
        )}

        {/* Per-client leaderboard */}
        {clients.length > 0 && (
          <div className="mt-4 border-t pt-3">
            <div className="text-muted-foreground mb-2 flex items-center justify-between text-xs font-mono uppercase">
              <span>Top 5 by spend</span>
              <Badge variant="muted" className="px-1.5 py-0 text-[9px]">
                live
              </Badge>
            </div>
            <div className="space-y-1.5">
              {clients
                .slice()
                .sort(
                  (a, b) =>
                    Number(b.kpi?.spend30d ?? 0) -
                    Number(a.kpi?.spend30d ?? 0),
                )
                .slice(0, 5)
                .map((c, i) => {
                  const spend = Number(c.kpi?.spend30d ?? 0);
                  const conv = Number(c.kpi?.conversions30d ?? 0);
                  const hasData = spend > 0 || conv > 0;
                  return (
                    <div
                      key={c.clientId}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="text-muted-foreground w-4 text-right font-mono text-xs">
                          {i + 1}
                        </span>
                        <span className="truncate font-medium">{c.nama}</span>
                        {c.adsPaused && (
                          <Badge
                            variant="warning"
                            className="px-1 py-0 text-[9px]"
                          >
                            paused
                          </Badge>
                        )}
                      </div>
                      <div className="text-muted-foreground flex gap-3 font-mono text-xs">
                        {hasData ? (
                          <>
                            <span>{formatIDR(spend)}</span>
                            <span className="tabular-nums">
                              {Math.round(conv).toLocaleString("id-ID")} conv
                            </span>
                          </>
                        ) : (
                          <span className="text-xs italic">no spend</span>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Kpi({
  icon: Icon,
  label,
  value,
  sub,
  positive,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  positive?: boolean;
}) {
  return (
    <div className="bg-card space-y-1 rounded-lg border p-3">
      <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-mono uppercase">
        <Icon className="h-3 w-3" />
        {label}
      </div>
      <div className="text-base font-semibold tabular-nums">{value}</div>
      {sub && (
        <div
          className={`text-xs ${
            positive === true
              ? "text-success"
              : positive === false
                ? "text-destructive"
                : "text-muted-foreground"
          }`}
        >
          {sub}
        </div>
      )}
    </div>
  );
}
