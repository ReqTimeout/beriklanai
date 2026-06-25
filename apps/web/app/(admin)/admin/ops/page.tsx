import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import {
  getWorkersList,
  getSupervision,
  aggregateWorkers,
  getSchedules,
  getHealthSummary,
  getCronLinux,
} from "@/lib/api/admin";
import { OpsDashboardShell } from "./_components/ops-dashboard-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ops Dashboard · AgencyOS" };

export default async function OpsDashboardPage() {
  const [list, supervision, schedulesRes, health, linuxCrons] =
    await Promise.all([
      getWorkersList(),
      getSupervision(),
      getSchedules(),
      getHealthSummary(),
      getCronLinux(),
    ]);

  const workers = list?.items || supervision?.workers || [];
  const aggregate = aggregateWorkers(workers);

  const credChecks = (supervision as Record<string, unknown> | null)?.credentialChecks as
    | { platform: string; is_valid: number; response_ms: number; error_message: string | null; checked_at: string }[]
    | undefined;

  return (
    <Suspense fallback={<PageSkeleton />}>
      <OpsDashboardShell
        workers={workers}
        aggregate={aggregate}
        schedules={schedulesRes?.jobs ?? []}
        scheduleSummary={schedulesRes?.summary ?? null}
        health={health}
        linuxCrons={linuxCrons?.crons ?? []}
        healthScore={supervision?.healthScore ?? null}
        openAlerts={health?.open_alerts ?? supervision?.openAlerts?.length ?? 0}
        credentialChecks={credChecks ?? []}
      />
    </Suspense>
  );
}
