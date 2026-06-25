import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { CompetitorsShell } from "./_components/competitors-shell";
import { requireAdmin } from "@/lib/auth/guards";
import {
  getClientsBasic,
  getCompetitorIntelligence,
  getCompetitorMovements,
  getAuctionInsights,
  getCompetitiveAlerts,
} from "@/lib/api/admin";

export const dynamic = "force-dynamic";
export const metadata = { title: "Competitors · AgencyOS" };

export default async function CompetitorsPage() {
  await requireAdmin();

  const clients = await getClientsBasic();

  const competitorMaps = await Promise.all(
    clients.map(async (client) => {
      const data = await getCompetitorIntelligence(client.client_id);
      const list = (data?.competitors ?? []).map((c: any) => ({
        ...c,
        client_id: client.client_id,
        client_name: client.nama,
      }));
      return list as any[];
    })
  );

  const auctionMaps = await Promise.all(
    clients.map(async (client) => {
      const data = (await getAuctionInsights(client.client_id)) as any;
      const items = Array.isArray(data?.insights)
        ? data.insights
        : Array.isArray(data?.rows)
        ? data.rows
        : Array.isArray(data)
        ? data
        : [];
      return items.map((row: any) => ({
        ...row,
        client_id: client.client_id,
        client_name: client.nama,
      }));
    })
  );

  const [movementsRaw, alertsRes] = await Promise.all([
    getCompetitorMovements(),
    getCompetitiveAlerts(),
  ]);

  const movementsAny = movementsRaw as any;
  const movementsList = Array.isArray(movementsAny?.movements)
    ? movementsAny.movements
    : Array.isArray(movementsAny?.items)
    ? movementsAny.items
    : Array.isArray(movementsAny)
    ? movementsAny
    : [];

  const alertsList = alertsRes?.alerts ?? [];

  return (
    <Suspense fallback={<PageSkeleton />}>
      <CompetitorsShell
        competitors={competitorMaps.flat() as any}
        auctions={auctionMaps.flat() as any}
        movements={movementsList as any}
        alerts={alertsList as any}
        clients={clients.map((c) => ({ client_id: c.client_id, nama: c.nama }))}
      />
    </Suspense>
  );
}