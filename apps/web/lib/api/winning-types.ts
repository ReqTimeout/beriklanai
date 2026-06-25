/**
 * Winning Campaign Finder types (P0-1).
 * Wraps /api/admin/winning-campaigns endpoint which joins
 *   - campaign_dna (per-campaign performance + DNA signature)
 *   - winning_strategy_recommendations (per-client AI-generated action items)
 *   - clients (client names for display)
 */

export type PerformanceBucket = "winning" | "mixed" | "learning" | "strong" | "champion" | "losing";

export interface WinningCampaign {
  id: number;
  client_id: string;
  client_name: string | null;
  campaign_id: string;
  campaign_name: string | null;
  industry: string | null;
  source_platform: string;
  performance_bucket: PerformanceBucket;
  signal_quality: number;
  ctr: number;
  cpc: number;
  cvr: number;
  cpa: number;
  impressions_total: number;
  clicks_total: number;
  spend_total: number;
  conversions_total: number;
  top_keyword: string | null;
  top_headline: string | null;
  top_final_url: string | null;
  dna_signature: string | null;
  sample_count: number;
  latest_snapshot_at: string | null;
  updated_at: string;
}

export interface WinningCampaignSummary {
  total_campaigns: number;
  winning: number;
  mixed: number;
  learning: number;
  strong: number;
  losing: number;
  avg_signal_quality: number;
  avg_ctr: number;
  avg_cpa: number;
  total_spend_30d: number;
  total_conversions_30d: number;
  total_clients: number;
  last_updated_at: string | null;
}

export interface RecommendationAction {
  device?: string;
  type?: string;
  action: string;
  reason: string;
  priority?: "low" | "medium" | "high" | "critical";
  expected_impact?: string;
}

export interface WinningRecommendation {
  id: number;
  client_id: string;
  client_name: string | null;
  generated_at: string;
  status: "pending" | "applied" | "rejected" | "expired" | string;
  applied_at: string | null;
  actions: RecommendationAction[];
  action_count: number;
  high_priority_count: number;
}

export interface RecommendationStats {
  total: number;
  pending: number;
  applied: number;
  rejected: number;
  expired: number;
  last_generated_at: string | null;
  action_type_breakdown: Array<{ action_prefix: string; count: number }>;
}

export interface WinningCampaignsResponse {
  summary: WinningCampaignSummary;
  campaigns: WinningCampaign[];
  recommendations: WinningRecommendation[];
  rec_stats: RecommendationStats;
  filter: {
    clientId: string | null;
    bucket: PerformanceBucket | "all";
    limit: number;
  };
}

/* ─────────────────────────────────────────────────────────────
   Queue items created from a winning rec (apply creates these).
   Each item flows through /admin/queues → strategy-executor.
   ───────────────────────────────────────────────────────────── */

export type QueueStatus = "proposed" | "executing" | "done" | "failed" | string;
export type ApprovalStatus = "pending" | "approved" | "rejected" | "auto" | string;
export type QueueType = "brain" | "human" | "worker" | string;
export type MetricStatus = "improved" | "worsened" | "neutral" | "unknown" | string;

export interface QueueItem {
  id: number;
  client_id: string;
  action_area: string;
  priority: string;
  recommendation: string;
  status: QueueStatus;
  approval_status: ApprovalStatus;
  queue_type: QueueType;
  primary_metric: string | null;
  metric_value_before: number | null;
  metric_value_after: number | null;
  metric_delta_pct: number | null;
  metric_status: MetricStatus | null;
  execution_output: string | null;
  last_result: string | null;
  last_run_at: string | null;
  worker_completed_at: string | null;
}

export interface QueueItemSummary {
  total: number;
  pending_approval: number;
  auto_worker: number;
  done: number;
  failed: number;
  with_metric_after: number;
}

export interface QueueItemsResponse {
  ok: boolean;
  source_ref: string;
  summary: QueueItemSummary;
  items: QueueItem[];
}

/* ─────────────────────────────────────────────────────────────
   Winning Patterns Library (google_ads_patterns table)
   ───────────────────────────────────────────────────────────── */

export interface WinningPattern {
  id: number;
  industry: string;
  pattern_signature: string;
  pattern_label: string | null;
  pattern_family: string | null;
  status: string;
  evidence_count: number;
  success_count: number;
  failure_count: number;
  success_rate: number;
  avg_ctr: number;
  avg_cvr: number;
  avg_cpa: number;
  avg_spend: number;
  impact_score: number;
  promoted_to_playbook: boolean;
  playbook_id: number | null;
  last_seen_at: string | null;
  updated_at: string | null;
}

export interface WinningPatternsResponse {
  patterns: WinningPattern[];
  industries: Array<{ industry: string; count: number }>;
  filter: {
    industry: string | null;
    success_rate_min: number;
    evidence_min: number;
    limit: number;
  };
}

/* ─────────────────────────────────────────────────────────────
   Worker heartbeat (for workflow header)
   ───────────────────────────────────────────────────────────── */

export interface WorkerHeartbeat {
  workerName: string;
  status: string;
  lastRun: string | null;
  lastSuccess: string | null;
  consecutiveFailures: number;
}
