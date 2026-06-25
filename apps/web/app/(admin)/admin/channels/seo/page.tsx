import {
  getChannelSeoSummary,
  getClientsBasic,
  getWorkerStatus,
  getIntegrations,
} from "@/lib/api/admin";
import { SeoShell } from "./_components/seo-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "SEO" };

export default async function SeoChannelPage() {
  const [summary, clients, workers, integrations] = await Promise.all([
    getChannelSeoSummary(),
    getClientsBasic(),
    getWorkerStatus(),
    getIntegrations(),
  ]);

  return (
    <SeoShell
      summary={summary}
      clients={clients}
      workers={workers?.workers ?? []}
      credentials={integrations?.credentials ?? []}
    />
  );
}
