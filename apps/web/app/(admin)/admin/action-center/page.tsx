import { getActionCenter } from "@/lib/api/admin";
import { ActionCenterShell } from "./_components/action-center-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Action Center" };

export default async function ActionCenterPage() {
  const data = await getActionCenter();

  return (
    <ActionCenterShell
      items={data?.items ?? []}
      total={data?.total ?? 0}
      summary={data?.summary ?? null}
      timestamp={data?.timestamp ?? null}
    />
  );
}
