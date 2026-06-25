import Link from "next/link";
import { Trophy, TrendingUp, ArrowRight, Zap } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminBadge } from "@/components/admin";
import { getWinningCampaigns } from "@/lib/api/admin";
import { cn } from "@/lib/utils";

export async function WinningCampaignsMini() {
  const data = await getWinningCampaigns(undefined, "all", 5);

  if (!data) return null;

  const summary = data.summary;
  const campaigns = data.campaigns ?? [];
  const recs = data.recommendations ?? [];
  const recStats = data.rec_stats;

  if (summary.total_campaigns === 0 && recStats.total === 0) return null;

  const winning = summary.winning ?? 0;
  const losing = summary.losing ?? 0;
  const total = summary.total_campaigns ?? 0;

  return (
    <Card className="group relative overflow-hidden border-emerald-500/20 bg-gradient-to-br from-emerald-500/5 via-transparent to-transparent transition-all duration-200 hover:border-emerald-500/40 hover:shadow-lg hover:shadow-emerald-500/5">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Trophy className="size-4 text-emerald-500" />
              Winning Campaigns
            </CardTitle>
            <CardDescription className="mt-0.5">
              {total} campaign · {winning} winning · {losing} losing
            </CardDescription>
          </div>
          {recStats.pending > 0 && (
            <AdminBadge label={`${recStats.pending} REC`} tone="violet" />
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Summary bar */}
        <div className="flex h-2 overflow-hidden rounded-full">
          <div
            className="bg-emerald-500 transition-all duration-500"
            style={{ width: `${total > 0 ? (winning / total) * 100 : 0}%` }}
            title={`Winning: ${winning}`}
          />
          <div
            className="bg-blue-500 transition-all duration-500"
            style={{ width: `${total > 0 ? ((summary.strong ?? 0) / total) * 100 : 0}%` }}
            title={`Strong: ${summary.strong ?? 0}`}
          />
          <div
            className="bg-amber-500 transition-all duration-500"
            style={{ width: `${total > 0 ? ((summary.mixed ?? 0) / total) * 100 : 0}%` }}
            title={`Mixed: ${summary.mixed ?? 0}`}
          />
          <div
            className="bg-rose-500 transition-all duration-500"
            style={{ width: `${total > 0 ? (losing / total) * 100 : 0}%` }}
            title={`Losing: ${losing}`}
          />
        </div>

        {/* Win rate + CPA */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div>
            <div className="text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {total > 0 ? Math.round((winning / total) * 100) : 0}%
            </div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Win Rate</div>
          </div>
          <div>
            <div className="text-lg font-bold tabular-nums">
              {summary.avg_ctr ? `${(summary.avg_ctr * 100).toFixed(1)}%` : "—"}
            </div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Avg CTR</div>
          </div>
          <div>
            <div className="text-lg font-bold tabular-nums">
              {summary.avg_cpa ? `Rp ${(summary.avg_cpa / 1000).toFixed(0)}K` : "—"}
            </div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Avg CPA</div>
          </div>
        </div>

        {/* Top winning campaigns */}
        {campaigns.filter((c) => c.performance_bucket === "winning" || c.performance_bucket === "champion").slice(0, 2).map((c, i) => (
          <div key={i} className="flex items-center gap-2 rounded-lg border p-2.5 text-sm">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15">
              <TrendingUp className="size-3.5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{c.campaign_name ?? c.campaign_id}</div>
              <div className="truncate text-xs text-muted-foreground">{c.client_name ?? c.client_id}</div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-xs font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                ROAS {c.spend_total > 0 ? ((c.conversions_total * 50000) / c.spend_total).toFixed(1) : "—"}
              </div>
            </div>
          </div>
        ))}

        {/* Pending recommendations */}
        {recs.filter((r) => r.status === "pending").slice(0, 2).map((rec, i) => (
          <div key={`rec-${i}`} className="rounded-lg border border-violet-500/20 bg-violet-500/5 p-2.5">
            <div className="flex items-center gap-2">
              <Zap className="size-3 text-violet-500" />
              <span className="text-sm font-medium">{rec.client_name ?? rec.client_id}</span>
              {rec.high_priority_count > 0 && (
                <AdminBadge label={`${rec.high_priority_count} HIGH`} tone="red" />
              )}
            </div>
            <div className="mt-1 flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{rec.action_count} action recommended</span>
            </div>
          </div>
        ))}

        {/* Footer link */}
        <Link
          href="/admin/intel/winning"
          className="flex items-center justify-between rounded-lg border border-dashed p-2 text-sm transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/5"
        >
          <span className="flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
            <Trophy className="size-3" />
            Lihat Winning Detail
          </span>
          <ArrowRight className="size-3 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </Link>
      </CardContent>
    </Card>
  );
}