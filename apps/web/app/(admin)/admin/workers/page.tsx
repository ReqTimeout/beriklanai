import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import {
  getWorkersList,
  getSupervision,
  aggregateWorkers,
} from "@/lib/api/admin";
import { WorkersShell } from "./_components/workers-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Workers · AgencyOS" };

export default async function WorkersPage() {
  const [list, supervision] = await Promise.all([
    getWorkersList(),
    getSupervision(),
  ]);

  // Prefer list.items (canonical), fallback to supervision.workers
  const workers = list?.items || supervision?.workers || [];
  const aggregate = aggregateWorkers(workers);

  return (
    <Suspense fallback={<PageSkeleton />}>
      <WorkersShell
        workers={workers}
        aggregate={aggregate}
        healthScore={supervision?.healthScore ?? null}
        healthEmoji={supervision?.healthEmoji ?? null}
        openAlerts={supervision?.openAlerts?.length ?? 0}
      />
    </Suspense>
  );
}
