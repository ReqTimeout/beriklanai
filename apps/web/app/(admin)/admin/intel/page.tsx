import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { requireAdmin } from "@/lib/auth/guards";
import {
  getAILearningStatus,
  getBrainInsights,
  getKeywordIntelligence,
  getLLMBrainHealth,
  getLLMUsage,
  getPlaybooks,
  getStrategy,
  getStrategyTimeline,
  getWinningCampaigns,
  getZeroCpcKeywords,
  getClientsBasic,
  getCompetitors,
} from "@/lib/api/admin";
import { listClientMemoryFilesWithMeta } from "@/lib/api/memory";
import { IntelHubShell } from "./_components/intel-hub-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Intel Hub · AgencyOS" };

export default async function IntelHubPage() {
  await requireAdmin();

  const [
    kwRes,
    zeroCpcRes,
    stratRes,
    pbRes,
    learnRes,
    llmHealthRes,
    llmUsageRes,
    winRes,
    insightsRes,
    timelineRes,
    clients,
  ] = await Promise.allSettled([
    getKeywordIntelligence({ limit: 1 }),
    getZeroCpcKeywords({ limit: 1 }),
    getStrategy({ limit: 1 }),
    getPlaybooks({ limit: 1 }),
    getAILearningStatus(),
    getLLMBrainHealth(),
    getLLMUsage("24h"),
    getWinningCampaigns(),
    getBrainInsights(undefined, 5),
    getStrategyTimeline(undefined, 10),
    getClientsBasic(),
  ]);

  const kwSummary = kwRes.status === "fulfilled" ? kwRes.value?.summary ?? null : null;
  const zeroCpcSummary =
    zeroCpcRes.status === "fulfilled" ? zeroCpcRes.value?.summary ?? null : null;
  const stratSummary =
    stratRes.status === "fulfilled" ? stratRes.value?.summary ?? null : null;
  const pbSummary = pbRes.status === "fulfilled" ? pbRes.value?.summary ?? null : null;
  const learnStats =
    learnRes.status === "fulfilled" ? learnRes.value?.stats ?? null : null;
  const llmHealth =
    llmHealthRes.status === "fulfilled" ? llmHealthRes.value ?? null : null;
  const llmUsage =
    llmUsageRes.status === "fulfilled" ? llmUsageRes.value?.summary ?? null : null;
  const winData = winRes.status === "fulfilled" ? winRes.value?.summary ?? null : null;
  const insights =
    insightsRes.status === "fulfilled" ? insightsRes.value?.insights ?? [] : [];
  const timeline =
    timelineRes.status === "fulfilled" ? timelineRes.value?.items ?? [] : [];
  const clientList =
    clients.status === "fulfilled" ? (clients.value as any[]) ?? [] : [];

  // Count clients profiled (have memory files)
  const profiledClients = await Promise.all(
    clientList.map((c) => listClientMemoryFilesWithMeta(c.client_id)),
  );
  const clientsProfiled = profiledClients.filter((files) => files.length > 0).length;

  // Count competitors tracked (sum across clients)
  let competitorsTotal = 0;
  await Promise.all(
    clientList.slice(0, 20).map(async (c) => {
      try {
        const data = await getCompetitors(c.client_id);
        competitorsTotal += (data?.competitors ?? []).length;
      } catch {
        // ignore
      }
    }),
  );

  return (
    <Suspense fallback={<PageSkeleton />}>
      <IntelHubShell
        kwSummary={kwSummary}
        zeroCpcSummary={zeroCpcSummary}
        stratSummary={stratSummary}
        pbSummary={pbSummary}
        learnStats={learnStats}
        llmHealth={llmHealth}
        llmUsage={llmUsage}
        winData={winData}
        insights={insights}
        timeline={timeline}
        clientsTotal={clientList.length}
        clientsProfiled={clientsProfiled}
        competitorsTotal={competitorsTotal}
      />
    </Suspense>
  );
}