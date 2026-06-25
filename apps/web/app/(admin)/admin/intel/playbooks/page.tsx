import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { getPlaybooks } from "@/lib/api/admin";
import { PlaybooksShell } from "./_components/playbooks-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Playbooks · AgencyOS" };

export default async function PlaybooksPage({
  searchParams,
}: {
  searchParams: Promise<{
    niche?: string;
    pattern_status?: string;
  }>;
}) {
  const sp = await searchParams;
  const data = await getPlaybooks({
    niche: sp.niche,
    pattern_status: sp.pattern_status,
  });
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PlaybooksShell
        playbooks={data?.playbooks ?? []}
        patterns={data?.patterns ?? []}
        applications={data?.applications ?? []}
        summary={data?.summary ?? {
          playbook_total: 0,
          pattern_total: 0,
          pattern_by_status: {},
          avg_confidence: 0,
          max_confidence: 0,
          pattern_by_client: [],
          application_total: 0,
          application_by_outcome: {},
          niches: [],
        }}
        timestamp={data?.timestamp ?? new Date().toISOString()}
        initialNiche={sp.niche ?? ""}
        initialPatternStatus={sp.pattern_status ?? ""}
      />
    </Suspense>
  );
}
