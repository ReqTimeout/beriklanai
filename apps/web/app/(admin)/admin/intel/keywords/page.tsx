import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import {
  getKeywordIntelligence,
  getSeoKeywords,
  getZeroCpcKeywords,
  getWorkerStatus,
} from "@/lib/api/admin";
import { KeywordsShell } from "./_components/keywords-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Keyword Miner · AgencyOS" };

const emptyIntelligenceSummary = {
  intelligence_total: 0,
  intelligence_returned: 0,
  intelligence_by_category: [],
  intelligence_by_source: [],
  intelligence_by_priority: [],
  intelligence_by_client: [],
  pending_approval: 0,
  auto_approved: 0,
  high_priority_pending: 0,
  applied_last_7d: 0,
  with_feedback: 0,
  avg_result_score: null,
  oldest_pending_days: null,
};

const emptySeoSummary = {
  total: 0,
  by_status: [],
  indexed: 0,
  not_indexed: 0,
  pending_index: 0,
  avg_position: null,
  total_clicks_30d: 0,
  total_impressions_30d: 0,
  with_backlink: 0,
  by_client: [],
};

const emptyZeroCpcSummary = {
  total: 0,
  by_status: [],
  by_competition: [],
  by_client: [],
  discovered_last_7d: 0,
  applied_total: 0,
};

export default async function KeywordsPage({
  searchParams,
}: {
  searchParams: Promise<{
    client_id?: string;
    category?: string;
    source?: string;
    priority?: string;
    status?: string;
    approval_status?: string;
    limit?: string;
    offset?: string;
  }>;
}) {
  const sp = await searchParams;
  const limit = Math.min(parseInt(sp.limit || "100", 10) || 100, 500);
  const offset = Math.max(parseInt(sp.offset || "0", 10) || 0, 0);

  const [intelligence, seo, zeroCpc, workerStatus] = await Promise.all([
    getKeywordIntelligence({
      client_id: sp.client_id,
      category: sp.category,
      source: sp.source,
      priority: sp.priority,
      status: sp.status,
      approval_status: sp.approval_status,
      limit,
      offset,
    }),
    getSeoKeywords({
      client_id: sp.client_id,
      status: sp.status,
      limit,
      offset,
    }),
    getZeroCpcKeywords({
      client_id: sp.client_id,
      status: sp.status,
      limit,
      offset,
    }),
    getWorkerStatus(),
  ]);

  return (
    <Suspense fallback={<PageSkeleton />}>
      <KeywordsShell
        intelligence={intelligence?.intelligence ?? []}
        intelligenceSummary={intelligence?.summary ?? emptyIntelligenceSummary}
        seoKeywords={seo?.seo_keywords ?? []}
        seoSummary={seo?.summary ?? emptySeoSummary}
        zeroCpcKeywords={zeroCpc?.keywords ?? []}
        zeroCpcSummary={zeroCpc?.summary ?? emptyZeroCpcSummary}
        workers={workerStatus?.workers ?? []}
        timestamp={intelligence?.timestamp ?? new Date().toISOString()}
        initialClientId={sp.client_id ?? ""}
        initialCategory={sp.category ?? ""}
        initialSource={sp.source ?? ""}
        initialPriority={sp.priority ?? ""}
        initialStatus={sp.status ?? ""}
        initialApprovalStatus={sp.approval_status ?? ""}
      />
    </Suspense>
  );
}
