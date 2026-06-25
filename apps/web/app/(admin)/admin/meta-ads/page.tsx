import {
  getChannelMetaAdsSummary,
  getClientsBasic,
  getWorkerStatus,
  getIntegrations,
} from "@/lib/api/admin";
import { MetaAdsShell } from "./_components/meta-ads-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Meta Ads" };

export default async function MetaAdsPage() {
  const [summary, clients, workers, integrations] = await Promise.all([
    getChannelMetaAdsSummary(),
    getClientsBasic(),
    getWorkerStatus(),
    getIntegrations(),
  ]);

  return (
    <MetaAdsShell
      summary={summary}
      clients={clients}
      workers={workers?.workers ?? []}
      credentials={integrations?.credentials ?? []}
    />
  );
}
