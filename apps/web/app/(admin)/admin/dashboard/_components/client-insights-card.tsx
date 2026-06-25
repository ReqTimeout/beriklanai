import Link from "next/link";
import { Lightbulb, TrendingUp, AlertCircle, Target, ArrowRight } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminBadge } from "@/components/admin";
import { getBrainInsights } from "@/lib/api/admin";
import { cn } from "@/lib/utils";

export async function ClientInsightsCard() {
  const data = await getBrainInsights(undefined, 10);

  if (!data || !data.insights || data.insights.length === 0) return null;

  const insights = data.insights.slice(0, 3);

  return (
    <Card className="group relative overflow-hidden border-amber-500/20 bg-gradient-to-br from-amber-500/5 via-transparent to-transparent transition-all duration-200 hover:border-amber-500/40 hover:shadow-lg hover:shadow-amber-500/5">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Lightbulb className="size-4 text-amber-500" />
              Client Insights
            </CardTitle>
            <CardDescription className="mt-0.5">
              {data.total ?? 0} insight total · top {insights.length}
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {insights.map((insight, i) => (
          <div
            key={i}
            className={cn(
              "rounded-lg border p-3 transition-colors",
              "border-border bg-muted/20 hover:bg-muted/40",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <Link
                href={`/admin/clients/${insight.client_id}`}
                className="text-sm font-semibold hover:text-primary hover:underline"
              >
                {insight.client_name ?? insight.client_id}
              </Link>
              {insight.confidence != null && (
                <AdminBadge
                  label={`${Math.round(insight.confidence * 100)}%`}
                  tone={insight.confidence >= 0.8 ? "emerald" : insight.confidence >= 0.5 ? "amber" : "slate"}
                />
              )}
            </div>

            {insight.strength && (
              <div className="mt-2 flex items-start gap-1.5 text-xs">
                <TrendingUp className="mt-0.5 size-3 shrink-0 text-emerald-500" />
                <span className="text-muted-foreground">
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">Kekuatan: </span>
                  {insight.strength}
                </span>
              </div>
            )}
            {insight.weakness && (
              <div className="mt-1 flex items-start gap-1.5 text-xs">
                <AlertCircle className="mt-0.5 size-3 shrink-0 text-rose-500" />
                <span className="text-muted-foreground">
                  <span className="font-medium text-rose-600 dark:text-rose-400">Weakness: </span>
                  {insight.weakness}
                </span>
              </div>
            )}
            {insight.opportunity && (
              <div className="mt-1 flex items-start gap-1.5 text-xs">
                <Target className="mt-0.5 size-3 shrink-0 text-blue-500" />
                <span className="text-muted-foreground">
                  <span className="font-medium text-blue-600 dark:text-blue-400">Opportunity: </span>
                  {insight.opportunity}
                </span>
              </div>
            )}
          </div>
        ))}

        <Link
          href="/admin/brain"
          className="flex items-center justify-between rounded-lg border border-dashed p-2 text-sm transition-colors hover:border-amber-500/40 hover:bg-amber-500/5"
        >
          <span className="flex items-center gap-1.5 font-medium text-amber-600 dark:text-amber-400">
            <Lightbulb className="size-3" />
            Lihat Semua Insight
          </span>
          <ArrowRight className="size-3 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </Link>
      </CardContent>
    </Card>
  );
}