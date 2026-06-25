import Link from "next/link";
import { Bot, Clock, CheckCircle2, Loader2, XCircle, ArrowRight } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminBadge } from "@/components/admin";
import { getAILearningStatus } from "@/lib/api/admin";
import { cn } from "@/lib/utils";

export async function AiLearningCard() {
  const data = await getAILearningStatus();

  if (!data) return null;

  const stats = data.stats;
  const jobs = data.jobs ?? [];
  const runningJobs = jobs.filter((j) => j.status === "running");
  const hasJobs = stats.total_jobs > 0;

  if (!hasJobs) return null;

  const lastJobAt = stats.last_job_at ? new Date(stats.last_job_at) : null;
  const hoursAgo = lastJobAt
    ? Math.round((Date.now() - lastJobAt.getTime()) / (1000 * 60 * 60))
    : null;

  return (
    <Card className="group relative overflow-hidden border-blue-500/20 bg-gradient-to-br from-blue-500/5 via-transparent to-transparent transition-all duration-200 hover:border-blue-500/40 hover:shadow-lg hover:shadow-blue-500/5">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Bot className="size-4 text-blue-500" />
              AI Learning
            </CardTitle>
            <CardDescription className="mt-0.5">
              {runningJobs.length > 0
                ? `${runningJobs.length} job running sekarang`
                : hoursAgo !== null
                  ? `Last job: ${hoursAgo}h lalu`
                  : "Belum ada job"}
            </CardDescription>
          </div>
          <AdminBadge
            label={runningJobs.length > 0 ? "RUNNING" : stats.failed > 0 ? "ERROR" : "IDLE"}
            tone={runningJobs.length > 0 ? "blue" : stats.failed > 0 ? "red" : "slate"}
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Stats grid */}
        <div className="grid grid-cols-4 gap-1.5 text-center">
          <div className="rounded-lg bg-muted/40 p-2">
            <div className="text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {stats.completed}
            </div>
            <div className="flex items-center justify-center gap-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
              <CheckCircle2 className="size-2.5" />
              Done
            </div>
          </div>
          <div className="rounded-lg bg-muted/40 p-2">
            <div className="text-base font-bold tabular-nums text-blue-600 dark:text-blue-400">
              {stats.running}
            </div>
            <div className="flex items-center justify-center gap-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
              <Loader2 className="size-2.5" />
              Run
            </div>
          </div>
          <div className="rounded-lg bg-muted/40 p-2">
            <div className="text-base font-bold tabular-nums text-amber-600 dark:text-amber-400">
              {stats.pending}
            </div>
            <div className="flex items-center justify-center gap-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
              <Clock className="size-2.5" />
              Wait
            </div>
          </div>
          <div className="rounded-lg bg-muted/40 p-2">
            <div className="text-base font-bold tabular-nums text-rose-600 dark:text-rose-400">
              {stats.failed}
            </div>
            <div className="flex items-center justify-center gap-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
              <XCircle className="size-2.5" />
              Fail
            </div>
          </div>
        </div>

        {/* Running jobs with progress */}
        {runningJobs.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Running
            </div>
            {runningJobs.slice(0, 2).map((job, i) => (
              <div key={i} className="space-y-1.5 rounded-lg border border-blue-500/20 bg-blue-500/5 p-2.5">
                <div className="flex items-center justify-between">
                  <span className="truncate text-sm font-medium">{job.client_id}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {(job.progress ?? 0).toFixed(0)}%
                  </span>
                </div>
                {job.current_step && (
                  <div className="truncate text-xs text-muted-foreground">{job.current_step}</div>
                )}
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-500 transition-all duration-500"
                    style={{ width: `${job.progress ?? 0}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Footer link */}
        <Link
          href="/admin/intel/ai-learning"
          className="flex items-center justify-between rounded-lg border border-dashed p-2 text-sm transition-colors hover:border-blue-500/40 hover:bg-blue-500/5"
        >
          <span className="flex items-center gap-1.5 font-medium text-blue-600 dark:text-blue-400">
            <Bot className="size-3" />
            Lihat AI Learning
          </span>
          <ArrowRight className="size-3 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </Link>
      </CardContent>
    </Card>
  );
}