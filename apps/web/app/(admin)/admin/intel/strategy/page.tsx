import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import {
  getStrategy,
  getStrategyHistory,
  getStrategyTimeline,
  getStrategyAuditLog,
  getScoringRuns,
  getStrategyDeepInsights,
  getRollbackJobs,
  getSheetPending,
  getClientsBasic,
} from "@/lib/api/admin";
import { StrategyShell } from "./_components/strategy-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Strategy Brain · AgencyOS" };

export default async function StrategyPage({
  searchParams,
}: {
  searchParams: Promise<{ client_id?: string; event_type?: string; limit?: string }>;
}) {
  const sp = await searchParams;
  const limit = sp.limit ? Math.min(parseInt(sp.limit, 10) || 200, 500) : 200;
  const clientFilter = sp.client_id || undefined;

  const [
    data,
    history,
    timeline,
    auditLogDeep,
    scoringRuns,
    deepInsights,
    rollbackJobs,
    sheetPending,
    clients,
  ] = await Promise.all([
    getStrategy({
      client_id: sp.client_id,
      event_type: sp.event_type,
      limit,
    }),
    getStrategyHistory(clientFilter, 100),
    getStrategyTimeline(clientFilter, 100),
    getStrategyAuditLog(),
    getScoringRuns(),
    getStrategyDeepInsights(),
    getRollbackJobs(),
    getSheetPending(),
    getClientsBasic(),
  ]);

  return (
    <Suspense fallback={<PageSkeleton />}>
      <StrategyShell
        clientStrategies={data?.client_strategies ?? []}
        recommendations={data?.recommendations ?? []}
        auditLog={data?.audit_log ?? []}
        summary={data?.summary ?? {
          client_strategy_total: 0,
          avg_overall_score: 0,
          recommendation_total: 0,
          recommendation_by_status: {},
          audit_total: 0,
          audit_by_event: {},
          audit_by_risk: {},
          audit_last_24h: 0,
          recommendation_by_client: [],
          clients_with_strategy: 0,
        }}
        timestamp={data?.timestamp ?? new Date().toISOString()}
        initialClientId={sp.client_id ?? ""}
        initialEventType={sp.event_type ?? ""}
        history={history}
        timeline={timeline}
        auditLogDeep={auditLogDeep}
        scoringRuns={scoringRuns}
        deepInsights={deepInsights}
        rollbackJobs={rollbackJobs}
        sheetPending={sheetPending}
        clients={clients}
      />
    </Suspense>
  );
}