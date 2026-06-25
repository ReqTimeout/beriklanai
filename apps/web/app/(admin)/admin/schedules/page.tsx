import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { getSchedules } from "@/lib/api/admin";
import { SchedulesShell } from "./_components/schedules-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Schedules · AgencyOS" };

export default async function SchedulesPage() {
  const data = await getSchedules();
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SchedulesShell
        jobs={data?.jobs ?? []}
        summary={data?.summary ?? { total: 0, enabled: 0, with_failures: 0, never_run: 0 }}
        timestamp={data?.timestamp ?? new Date().toISOString()}
      />
    </Suspense>
  );
}
