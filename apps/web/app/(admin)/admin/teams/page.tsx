import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { getTeams, getClientsBasic } from "@/lib/api/admin";
import { TeamsShell } from "./_components/teams-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Teams · AgencyOS" };

const emptySummary = {
  total_teams: 0,
  active_teams: 0,
  archived_teams: 0,
  total_members: 0,
  total_assignments: 0,
};

export default async function TeamsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    limit?: string;
    offset?: string;
  }>;
}) {
  const sp = await searchParams;
  const limit = Math.min(parseInt(sp.limit || "100", 10) || 100, 500);
  const offset = Math.max(parseInt(sp.offset || "0", 10) || 0, 0);
  const status = (sp.status === "active" || sp.status === "archived") ? sp.status : undefined;

  const [res, clientsList] = await Promise.all([
    getTeams({ status, limit, offset }),
    getClientsBasic(),
  ]);

  const clients = (clientsList || []).map((c: { client_id: string; nama: string; domain?: string | null }) => ({
    client_id: c.client_id,
    nama: c.nama,
    domain: c.domain,
  }));

  return (
    <Suspense fallback={<PageSkeleton />}>
      <TeamsShell
        teams={res?.teams ?? []}
        summary={res?.summary ?? emptySummary}
        total={res?.total ?? 0}
        timestamp={res?.timestamp ?? new Date().toISOString()}
        initialStatus={status ?? ""}
        availableClients={clients}
      />
    </Suspense>
  );
}
