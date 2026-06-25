import Link from "next/link";
import { Brain, AlertTriangle, CheckCircle2, Zap, ArrowRight } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminBadge } from "@/components/admin";
import { getBrainStatus } from "@/lib/api/admin";
import { cn } from "@/lib/utils";

export async function AiBrainCard() {
  const status = await getBrainStatus();

  if (!status) return null;

  const attention = status.attention ?? [];
  const criticalAlerts = status.criticalAlerts ?? [];
  const recentLearning = status.recentLearning ?? [];
  const queue = status.queue;
  const workers = status.workers;

  const brainStatus = (workers?.dead ?? 0) > 0 ? "error" : (queue?.stuckRunning ?? 0) > 0 ? "warning" : "healthy";
  const hasAttention = attention.length > 0 || criticalAlerts.length > 0;

  return (
    <Card className="group relative overflow-hidden border-violet-500/20 bg-gradient-to-br from-violet-500/5 via-transparent to-transparent transition-all duration-200 hover:border-violet-500/40 hover:shadow-lg hover:shadow-violet-500/5">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Brain className={cn(
                "size-4",
                brainStatus === "healthy" && "text-emerald-500",
                brainStatus === "warning" && "text-amber-500",
                brainStatus === "error" && "text-rose-500",
              )} />
              AI Brain
            </CardTitle>
            <CardDescription className="mt-0.5">
              {brainStatus === "healthy" ? "Aktif & sehat" : brainStatus === "warning" ? "Ada stuck queue" : "Worker mati"}
            </CardDescription>
          </div>
          <AdminBadge
            label={brainStatus === "healthy" ? "SEHAT" : brainStatus === "warning" ? "PERHATIAN" : "ERROR"}
            tone={brainStatus === "healthy" ? "emerald" : brainStatus === "warning" ? "amber" : "red"}
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Stats row */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-muted/40 p-2">
            <div className="text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {queue?.doneToday ?? 0}
            </div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Done Today</div>
          </div>
          <div className="rounded-lg bg-muted/40 p-2">
            <div className={cn(
              "text-lg font-bold tabular-nums",
              (queue?.stuckRunning ?? 0) > 0 ? "text-amber-600 dark:text-amber-400" : "text-foreground",
            )}>
              {queue?.stuckRunning ?? 0}
            </div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Stuck</div>
          </div>
          <div className="rounded-lg bg-muted/40 p-2">
            <div className="text-lg font-bold tabular-nums">
              {queue?.totalApprovedPending ?? 0}
            </div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Pending</div>
          </div>
        </div>

        {/* Attention items */}
        {hasAttention && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <AlertTriangle className="size-3" />
              Perhatian
            </div>
            {attention.slice(0, 3).map((item, i) => (
              <div
                key={i}
                className={cn(
                  "flex items-start gap-2 rounded-lg border p-2 text-sm",
                  item.level === "critical"
                    ? "border-rose-500/30 bg-rose-500/5"
                    : item.level === "warning"
                      ? "border-amber-500/30 bg-amber-500/5"
                      : "border-border bg-muted/20",
                )}
              >
                <span className={cn(
                  "mt-0.5 size-2 shrink-0 rounded-full",
                  item.level === "critical" ? "bg-rose-500" : item.level === "warning" ? "bg-amber-500" : "bg-blue-500",
                )} />
                <span className="text-muted-foreground">{item.message}</span>
              </div>
            ))}
          </div>
        )}

        {/* Recent learning */}
        {recentLearning.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <CheckCircle2 className="size-3" />
              Learning Terbaru
            </div>
            {recentLearning.slice(0, 2).map((event, i) => (
              <div key={i} className="flex items-center gap-2 text-sm">
                <span className="size-1.5 rounded-full bg-violet-500" />
                <span className="font-medium text-foreground/90">{event.client_name ?? event.client_id}</span>
                <span className="truncate text-muted-foreground">{event.message}</span>
              </div>
            ))}
          </div>
        )}

        {/* Footer link */}
        <Link
          href="/admin/brain"
          className="flex items-center justify-between rounded-lg border border-dashed p-2 text-sm transition-colors hover:border-violet-500/40 hover:bg-violet-500/5"
        >
          <span className="flex items-center gap-1.5 font-medium text-violet-600 dark:text-violet-400">
            <Zap className="size-3" />
            Lihat Brain Detail
          </span>
          <ArrowRight className="size-3 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </Link>
      </CardContent>
    </Card>
  );
}