import { requireAdmin } from "@/lib/auth/guards";
import { getDashboard, summarizeWorkers, topQueueAreas } from "@/lib/api/admin";
import { DashboardActionBanner } from "./dashboard-pieces";
import { Skeleton } from "@/components/ui/skeleton";

export async function DashboardHeaderSection() {
  const user = await requireAdmin();
  const data = await getDashboard();

  const generatedAt = data?.generatedAt ? new Date(data.generatedAt) : new Date();
  const activeClients = data?.active_clients ?? 0;
  const totalClients = data?.total_clients ?? 0;
  const pendingClients = Math.max(0, totalClients - activeClients);
  const openAlerts = data?.open_alerts ?? 0;
  const criticalAlerts = data?.critical_alerts ?? 0;
  const warningAlerts = Math.max(0, openAlerts - criticalAlerts);
  const pendingApprovals = data?.approvalQueue?.filter((q) => q.approval_status === "pending").length ?? 0;

  const workerCounts = summarizeWorkers(data?.workers);
  const problemWorkers = workerCounts.error + workerCounts.stale + workerCounts.idle;

  const refTime = generatedAt.getTime();
  const SLA_MS = 24 * 60 * 60 * 1000;
  let stalePending = 0;
  const queue = data?.approvalQueue ?? [];
  for (let i = 0; i < queue.length; i += 1) {
    const q = queue[i];
    if (q.approval_status !== "pending") continue;
    const ref = q.approval_requested_at ?? q.created_at ?? q.last_run_at ?? null;
    if (!ref) continue;
    if (refTime - new Date(ref).getTime() > SLA_MS) stalePending += 1;
  }

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Selamat pagi" : hour < 18 ? "Selamat siang" : "Selamat malam";
  const greetingEmoji = hour < 12 ? "☀️" : hour < 18 ? "👋" : "🌙";
  const firstName = user.name.split(" ")[0];

  const statusLine =
    criticalAlerts > 0
      ? `🔴 ${criticalAlerts} alert kritis butuh aksi sekarang`
      : stalePending > 0
        ? `🟡 ${stalePending} approval lewat 24 jam — perlu ditindaklanjuti`
        : pendingApprovals > 0
          ? `🟡 ${pendingApprovals} item menunggu approval lo`
          : `🟢 Semua aman. Saatnya planning atau ngopi dulu ☕`;

  return (
    <>
      <div className="space-y-1">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <span>Dashboard</span>
              <span className="text-border">/</span>
              <span>Overview</span>
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
              {greeting}, <span className="text-primary">{firstName}</span> {greetingEmoji}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">{statusLine}</p>
          </div>
        </div>
      </div>

      <DashboardActionBanner
        criticalAlerts={criticalAlerts}
        stalePending={stalePending}
        workerErrorCount={workerCounts.error}
        pendingApprovals={pendingApprovals}
        warningAlerts={warningAlerts}
      />
    </>
  );
}

export function DashboardHeaderSectionSkeleton() {
  return (
    <>
      <div className="space-y-1">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <Skeleton className="h-4 w-32 mb-2" />
            <Skeleton className="h-8 w-64 mb-1" />
            <Skeleton className="h-5 w-96" />
          </div>
        </div>
      </div>
      <div className="rounded-2xl border border-dashed p-5">
        <div className="flex items-start gap-4">
          <Skeleton className="size-12 rounded-xl" />
          <div className="flex-1 space-y-3">
            <Skeleton className="h-6 w-64" />
            <Skeleton className="h-4 w-96" />
          </div>
        </div>
      </div>
    </>
  );
}
