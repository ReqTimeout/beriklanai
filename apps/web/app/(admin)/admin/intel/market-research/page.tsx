import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { requireAdmin } from "@/lib/auth/guards";
import { getClientsBasic } from "@/lib/api/admin";
import {
  listClientMemoryFilesWithMeta,
  readClientMemory,
} from "@/lib/api/memory";
import { MarketResearchShell } from "./_components/market-research-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Market Research · AgencyOS" };

export default async function MarketResearchPage() {
  await requireAdmin();

  const clients = (await getClientsBasic()) as Array<{
    client_id: string;
    nama: string;
    domain?: string;
  }>;

  // Read profile.md / business_context.md / goals.md + file metadata per client.
  const perClient = await Promise.all(
    clients.map(async (c) => {
      const [profile, context, goals, files] = await Promise.all([
        readClientMemory(c.client_id, "profile.md"),
        readClientMemory(c.client_id, "business_context.md"),
        readClientMemory(c.client_id, "goals.md"),
        listClientMemoryFilesWithMeta(c.client_id),
      ]);
      return {
        clientId: c.client_id,
        nama: c.nama,
        domain: c.domain ?? "",
        profile,
        context,
        goals,
        files,
      };
    }),
  );

  const clientsWithProfile = perClient.filter((p) => !!p.profile).length;

  return (
    <Suspense fallback={<PageSkeleton />}>
      <MarketResearchShell
        clients={perClient}
        stats={{
          total: perClient.length,
          profiled: clientsWithProfile,
        }}
      />
    </Suspense>
  );
}