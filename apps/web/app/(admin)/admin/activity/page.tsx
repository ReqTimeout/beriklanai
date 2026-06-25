import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { getActivity } from "@/lib/api/admin";
import { ActivityShell } from "./_components/activity-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Live Activity · AgencyOS" };

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ severity?: string; status?: string; event_type?: string; source?: string; limit?: string }>;
}) {
  const sp = await searchParams;
  const limit = sp.limit ? Math.min(parseInt(sp.limit, 10) || 200, 500) : 200;
  const data = await getActivity(limit, {
    severity: sp.severity,
    status: sp.status || "open",
    event_type: sp.event_type,
    source: sp.source,
  });
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ActivityShell
        events={data?.events ?? []}
        summary={data?.summary ?? {
          total_returned: 0,
          open_by_severity: { critical: 0, warning: 0, info: 0 },
          events_per_type: {},
          sources: [],
        }}
        logSnapshots={data?.log_snapshots ?? {}}
        timestamp={data?.timestamp ?? new Date().toISOString()}
        initialSeverity={sp.severity ?? ""}
        initialStatus={sp.status ?? "open"}
        initialEventType={sp.event_type ?? ""}
        initialSource={sp.source ?? ""}
      />
    </Suspense>
  );
}
