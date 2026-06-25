import {
  getChannelGoogleAdsSummary,
  getClientsBasic,
  getWorkerStatus,
  getIntegrations,
} from "@/lib/api/admin";
import { GoogleAdsShell } from "./_components/google-ads-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Google Ads" };

export default async function GoogleAdsChannelPage() {
  const [summary, clients, workers, integrations] = await Promise.all([
    getChannelGoogleAdsSummary(),
    getClientsBasic(),
    getWorkerStatus(),
    getIntegrations(),
  ]);

  const credentials = integrations?.credentials ?? [];

  // Derive target metrics from clients.basic if present, else defaults
  const activeClients = clients.filter((c) => c.status === "active");
  const monthlySpendTarget = activeClients.reduce(
    (s, c) => s + Number(c.monthly_ad_budget ?? 0),
    0,
  );
  const targetCpa = activeClients.length > 0
    ? activeClients.reduce((s, c) => s + Number(c.target_cpa ?? 50000), 0) / activeClients.length
    : 50000;
  const avgQualityScore = 7.0;

  return (
    <GoogleAdsShell
      summary={summary}
      clients={clients}
      workers={workers?.workers ?? []}
      credentials={credentials}
      targets={{
        monthlySpendTarget,
        targetCpa,
        avgQualityScore,
      }}
    />
  );
}
