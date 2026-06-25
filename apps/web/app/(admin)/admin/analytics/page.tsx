import { requireAdmin } from "@/lib/auth/guards";
import {
  getAnalyticsOverview,
  getClientsRich,
  getWorkerStatus,
  getIntegrations,
} from "@/lib/api/admin";
import { AnalyticsShell } from "./_components/analytics-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Analytics" };

export default async function AnalyticsPage() {
  await requireAdmin();
  const [overview, clients, workers, integrations] = await Promise.all([
    getAnalyticsOverview(),
    getClientsRich(),
    getWorkerStatus(),
    getIntegrations(),
  ]);

  return (
    <AnalyticsShell
      overview={overview}
      clients={(clients ?? []) as unknown as Array<Record<string, unknown>>}
      workers={workers?.workers ?? []}
      credentials={integrations?.credentials ?? []}
    />
  );
}
