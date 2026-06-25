import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { AILearningShell } from "./_components/ai-learning-shell";
import { requireAdmin } from "@/lib/auth/guards";
import {
  getAILearningStatus,
  getAIResearch,
  getClientsBasic,
  getStrategyPatterns,
} from "@/lib/api/admin";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI Learning · AgencyOS" };

export default async function AILearningPage() {
  await requireAdmin();
  const [learning, research, clients, patternsRaw] = await Promise.all([
    getAILearningStatus(),
    getAIResearch(),
    getClientsBasic(),
    getStrategyPatterns(),
  ]);

  const patternsRawAny = patternsRaw as any;
  const patterns = Array.isArray(patternsRawAny?.patterns)
    ? patternsRawAny.patterns
    : Array.isArray(patternsRawAny)
    ? patternsRawAny
    : [];

  return (
    <Suspense fallback={<PageSkeleton />}>
      <AILearningShell
        learning={learning}
        research={research}
        patterns={patterns}
        clients={clients.map((c) => ({ client_id: c.client_id, nama: c.nama }))}
      />
    </Suspense>
  );
}