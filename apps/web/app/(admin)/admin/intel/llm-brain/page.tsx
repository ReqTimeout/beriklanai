import { Suspense } from "react";
import { PageHeader } from "@/components/admin/page-header";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { requireAdmin } from "@/lib/auth/guards";
import {
  getBrainProviders,
  getBrainConfig,
} from "@/lib/api/admin";
import {
  getBrainUsageStats,
  getBrainCallLog,
} from "@/lib/api/brain-stats.server";
import { LLMBrainShell } from "./_components/llm-brain-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "LLM Brain · AgencyOS" };

export default async function LLMBrainPage() {
  await requireAdmin();

  const [providers, config, usage, callLog] = await Promise.all([
    getBrainProviders(),
    getBrainConfig(),
    getBrainUsageStats(),
    getBrainCallLog(100),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="LLM Brain"
        description="Central control panel for which LLM the AI agents use. Switch providers, manage API keys, run prompt tests, and monitor usage."
        breadcrumbs={[
          { label: "Dashboard", href: "/admin/dashboard" },
          { label: "Intel", href: "/admin/intel" },
          { label: "LLM Brain" },
        ]}
      />
      <Suspense fallback={<PageSkeleton />}>
        <LLMBrainShell
          providers={providers}
          config={config}
          usage={usage}
          callLog={callLog}
        />
      </Suspense>
    </div>
  );
}