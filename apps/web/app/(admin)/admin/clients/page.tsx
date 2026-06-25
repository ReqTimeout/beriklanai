import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import {
  getClientsRich,
  getClientsBasic,
  aggregateClients,
} from "@/lib/api/admin";
import { ClientsShell } from "./_components/clients-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Clients · AgencyOS" };

export default async function ClientsPage() {
  // Parallel fetch — rich data + basic list
  const [rich, basic] = await Promise.all([
    getClientsRich(),
    getClientsBasic(),
  ]);

  const aggregate = aggregateClients(rich);

  return (
    <Suspense fallback={<PageSkeleton />}>
      <ClientsShell rich={rich} basic={basic} aggregate={aggregate} />
    </Suspense>
  );
}
