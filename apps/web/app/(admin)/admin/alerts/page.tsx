import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import {
  getSystemAlerts,
  getCompetitiveAlerts,
  getAlertsSummary,
  getAlertsCount,
  getAlertTypeDistribution,
  aggregateAlerts,
} from "@/lib/api/admin";
import { AlertsShell } from "./_components/alerts-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Alerts · AgencyOS" };

export default async function AlertsPage() {
  // Parallel fetch of all 5 endpoints
  const [system, competitive, summary, count, byType] = await Promise.all([
    getSystemAlerts(),
    getCompetitiveAlerts(),
    getAlertsSummary().catch(() => null),
    Promise.resolve(getAlertsCount()),
    getAlertTypeDistribution(),
  ]);

  const aggregate = aggregateAlerts(system, competitive, byType);

  return (
    <Suspense fallback={<PageSkeleton />}>
      <AlertsShell
        system={system}
        competitive={competitive}
        summary={summary}
        count={count}
        byType={byType}
        aggregate={aggregate}
      />
    </Suspense>
  );
}
