import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { getJobs } from "@/lib/api/admin";
import { JobsShell } from "./_components/jobs-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Job History · AgencyOS" };

export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<{ task?: string; status?: string; limit?: string }>;
}) {
  const sp = await searchParams;
  const limit = sp.limit ? Math.min(parseInt(sp.limit, 10) || 200, 500) : 200;
  const data = await getJobs(limit, sp.task, sp.status);
  return (
    <Suspense fallback={<PageSkeleton />}>
      <JobsShell
        jobs={data?.jobs ?? []}
        summary={data?.summary ?? { total_in_cache: 0, failed_24h: 0, success_24h: 0, unique_tasks: 0 }}
        timestamp={data?.timestamp ?? new Date().toISOString()}
        initialTask={sp.task ?? ""}
        initialStatus={sp.status ?? "all"}
      />
    </Suspense>
  );
}
