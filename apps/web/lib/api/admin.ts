/**
 * Typed helpers for Agency OS admin backend.
 * Use serverFetch (RSC) for SSR, clientFetch for browser.
 */

import { serverFetch, clientFetch } from "./client";
import { apiGet, apiPost, apiPut, apiDelete } from "./client";
import type { DashboardData } from "./types";
import type {
  CompetitorIntelligenceResponse,
  CompetitorRow,
  AuctionInsight,
  AILearningJobsResponse,
  CompetitorRunResponse,
  AILearningTriggerResponse,
} from "./types";
import type {
  AILearningStatusResponse,
  AIResearchResponse,
} from "./ai-learning-types";
import type {
  BrainQueueResponse,
  HumanQueueResponse,
  WorkerQueueResponse,
  QueuesAggregateResponse,
  BrainQueueItem,
  WorkerHealthEntry,
  DeadLetterResponse,
  Invoice,
  InvoiceListResponse,
  InvoiceSingleResponse,
  InvoiceCreatePayload,
  InvoiceUpdatePayload,
  InvoiceMarkPaidPayload,
  InvoiceStatus,
  TeamListResponse,
  TeamDetailResponse,
  TeamCreatePayload,
  TeamUpdatePayload,
  TeamMemberAddPayload,
  TeamClientAssignPayload,
  TeamStatus,
  Tag,
  TagAssignmentList,
  TagCategory,
  TagTargetType,
  TagListResponse,
  TagDetailResponse,
  TagCreatePayload,
  TagUpdatePayload,
  TagAssignPayload,
  TagTargetResponse,
  BrainInsightsResponse,
  BrainMemoryResponse,
  BrainStatusResponse,
  AskBrainResponse,
  BrainProvider,
  BrainConfig,
  BrainConfigUpdatePayload,
  BrainConfigUpdateResponse,
  BrainTestResponse,
  LLMBrainHealthResponse,
  LLMBrainResponse,
  MetaAdsResponse,
  MetaAdsSummaryResponse,
  OutboundDashboardResponse,
  OutboundProspectsResponse,
  OutboundCampaignsResponse,
  OutboundDncResponse,
  OutboundEmailsResponse,
  AnalyticsOverview,
  IntegrationsResponse,
  IntegrationCredential,
  ChannelGoogleAdsSummaryResponse,
  ChannelSeoSummaryResponse,
  ChannelWhatsappSummaryResponse,
  ChannelEmailSummaryResponse,
  ActionCenterResponse,
  ClientDataStatusResponse,
  ClientCompletenessResponse,
  AdsDetailResponse,
  SeoDetailResponse,
  AiInsightsResponse,
  WorkerStatusRow,
  ClientArticlesResponse,
  StrategyHistoryItem,
  StrategyHistoryResponse,
  StrategyTimelineItem,
  StrategyTimelineResponse,
  StrategyCompareSnapshot,
  StrategyComparePairResponse,
  StrategyDeepInsight,
  StrategyDeepInsightsResponse,
  StrategyRollbackJobsResponse,
  StrategySheetPendingResponse,
  StrategyScoringRunsResponse,
  StrategyAuditLogResponse,
  RollbackJob,
  SheetPendingItem,
  ScoringRun,
  StrategyAuditLogEntry,
} from "./types";

/**
 * Fetch the composite admin dashboard payload.
 * Server-side: cookie auto-forwarded. Client-side: needs browser cookie.
 */
export async function getActionCenter(): Promise<ActionCenterResponse | null> {
  try {
    return await serverFetch<ActionCenterResponse>("/api/admin/action-center");
  } catch (err) {
    console.error("[admin] getActionCenter failed:", err);
    return null;
  }
}

export async function getActionCenterClient(): Promise<ActionCenterResponse | null> {
  try {
    return await clientFetch<ActionCenterResponse>("/api/admin/action-center");
  } catch (err) {
    console.error("[admin] getActionCenter (client) failed:", err);
    return null;
  }
}

export async function getDashboard(): Promise<DashboardData | null> {
  try {
    return await serverFetch<DashboardData>("/api/admin/dashboard");
  } catch (err) {
    console.error("[admin] getDashboard failed:", err);
    return null;
  }
}

export async function getDashboardClient(): Promise<DashboardData | null> {
  try {
    return await clientFetch<DashboardData>("/api/admin/dashboard");
  } catch (err) {
    console.error("[admin] getDashboard (client) failed:", err);
    return null;
  }
}

type WorkerStatusCounts = {
  total: number;
  success: number;
  disabled: number;
  stale: number;
  idle: number;
  error: number;
  other: number;
};

/**
 * Derive worker status counts from the workers array.
 */
export function summarizeWorkers(workers: DashboardData["workers"]): WorkerStatusCounts {
  const list = workers || [];
  const counts: WorkerStatusCounts = {
    total: list.length,
    success: 0,
    disabled: 0,
    stale: 0,
    idle: 0,
    error: 0,
    other: 0,
  };
  const keys: Array<keyof Omit<WorkerStatusCounts, "total">> = [
    "success",
    "disabled",
    "stale",
    "idle",
    "error",
    "other",
  ];
  const isCountKey = (k: string): k is keyof Omit<WorkerStatusCounts, "total"> =>
    (keys as string[]).includes(k);
  for (const w of list) {
    const s = (w.status || "other").toLowerCase();
    if (isCountKey(s) && s !== "other") {
      counts[s] += 1;
    } else {
      counts.other += 1;
    }
  }
  return counts;
}

/**
 * Aggregate approval queue by action_area to a compact top-N list.
 */
export function topQueueAreas(
  queue: DashboardData["approvalQueue"],
  n = 5,
) {
  const list = queue || [];
  const groups = new Map<
    string,
    { name: string; count: number; pending: number; workers: number; priority: string }
  >();
  for (const item of list) {
    const key = item.action_area || "other";
    if (!groups.has(key)) {
      groups.set(key, {
        name: key,
        count: 0,
        pending: 0,
        workers: 0,
        priority: item.priority,
      });
    }
    const g = groups.get(key)!;
    g.count += 1;
    if (item.approval_status === "pending") g.pending += 1;
    if (item.delegated_worker) g.workers += 1;
    // Promote group priority to highest seen
    if (
      item.priority === "critical" ||
      (item.priority === "high" && g.priority !== "critical")
    ) {
      g.priority = item.priority;
    }
  }
  return Array.from(groups.values())
    .sort((a, b) => b.pending - a.pending)
    .slice(0, n);
}

/**
 * Format a relative time string from a date.
 */
export function relativeTime(date: string | Date | null | undefined): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  const diff = Date.now() - d.getTime();
  if (diff < 0) return "just now";
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return `${day}d ago`;
}

/**
 * Format a number as compact IDR / generic compact.
 */
export function compactNumber(n: number | null | undefined, currency = ""): string {
  if (n == null || Number.isNaN(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${currency}${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${currency}${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${currency}${(n / 1_000).toFixed(1)}K`;
  return `${currency}${Math.round(n)}`;
}

/**
 * Connectivity summary: walk every nested array (sheets / whatsapp / whatsappTransport)
 * and count success/total entries.
 */
export function summarizeConnectivity(connectivity: DashboardData["connectivity"]) {
  if (!connectivity || typeof connectivity !== "object") {
    return { total: 0, success: 0, failed: 0, unknown: 0, percent: 0 };
  }
  let total = 0;
  let success = 0;
  let failed = 0;
  let unknown = 0;
  for (const key of Object.keys(connectivity)) {
    const v = (connectivity as Record<string, unknown>)[key];
    if (Array.isArray(v)) {
      for (const entry of v) {
        if (!entry || typeof entry !== "object") continue;
        const status = String((entry as Record<string, unknown>).status || "")
          .toLowerCase();
        total += 1;
        if (status === "success" || status === "ok" || status === "healthy") {
          success += 1;
        } else if (
          status === "error" ||
          status === "fail" ||
          status === "failed" ||
          status === "down"
        ) {
          failed += 1;
        } else {
          unknown += 1;
        }
      }
    }
  }
  const percent = total > 0 ? Math.round((success / total) * 100) : 0;
  return { total, success, failed, unknown, percent };
}

/**
 * Credentials / API health summary: walk apiHealth and count valid/total.
 */
export function summarizeApiHealth(apiHealth: DashboardData["apiHealth"]) {
  if (!apiHealth || typeof apiHealth !== "object") {
    return { total: 0, valid: 0, invalid: 0, percent: 0, errors: [] as string[] };
  }
  let total = 0;
  let valid = 0;
  const errors: string[] = [];
  for (const key of ["googleAds", "ga4", "gsc", "meta"]) {
    const cred = (apiHealth as Record<string, unknown>)[key];
    if (cred == null) continue;
    total += 1;
    const isValid = Number((cred as { is_valid?: number }).is_valid) === 1;
    if (isValid) valid += 1;
    else {
      const err = (cred as { error?: string | null }).error;
      if (err) errors.push(`${key}: ${err}`);
    }
  }
  const percent = total > 0 ? Math.round((valid / total) * 100) : 0;
  return { total, valid, invalid: total - valid, percent, errors };
}

/**
 * Reconciliation summary.
 */
export function summarizeReconciliation(
  recon: DashboardData["reconciliationHealth"],
) {
  if (!recon || typeof recon !== "object") {
    return { service: "—", status: "unknown", checked: 0, healthy: 0, mismatches: 0, percent: 0, lastRunAt: null as string | null };
  }
  const checked = Number(recon.checked ?? 0);
  const healthy = Number(recon.healthy ?? 0);
  const mismatches = Number(recon.mismatches ?? 0);
  const percent = checked > 0 ? Math.round((healthy / checked) * 100) : 0;
  return {
    service: recon.service ?? "—",
    status: recon.status ?? "unknown",
    checked,
    healthy,
    mismatches,
    percent,
    lastRunAt: recon.lastRunAt ?? null,
  };
}

/**
 * Learning audit summary.
 */
export function summarizeLearningAudit(
  audit: DashboardData["learningAuditHealth"],
) {
  if (!audit || typeof audit !== "object") {
    return { total: 0, ok: 0, pending: 0, incomplete: 0, error: 0, stuck: 0 };
  }
  return {
    total: Number(audit.total ?? 0),
    ok: Number(audit.ok ?? 0),
    pending: Number(audit.pending ?? 0),
    incomplete: Number(audit.incomplete ?? 0),
    error: Number(audit.error ?? 0),
    stuck: Number(audit.stuck ?? 0),
    lastEventAt: (audit as { lastEventAt?: string }).lastEventAt ?? null,
  };
}

/**
 * Control points: derive a clean list of { key, label, status, summary, percent }.
 */
export function controlPointsList(cp: DashboardData["controlPoints"]) {
  if (!cp || !Array.isArray(cp.items)) return [];
  return cp.items.map((it) => {
    const total = Number(it.metrics?.total ?? 0);
    let healthy = 0;
    if (it.key === "workers" || it.key === "strategy-queue") {
      healthy = total - Number(it.metrics?.redLine ?? it.metrics?.deadLetter ?? 0);
    } else if (it.key === "briefing-delivery") {
      healthy = Number(it.metrics?.delivered24h ?? 0);
    } else if (it.key === "rollback-orchestrator") {
      healthy = Number(it.metrics?.done24h ?? 0);
    }
    const percent = total > 0 ? Math.round((healthy / total) * 100) : 0;
    return {
      key: it.key,
      label: it.label,
      status: it.status,
      summary: it.summary ?? "",
      total,
      healthy,
      percent,
    };
  });
}

/**
 * Briefing channels — split into sent/failed counts.
 */
export function summarizeBriefings(
  channels: DashboardData["briefingHealth"],
) {
  if (!Array.isArray(channels)) {
    return { sent: 0, failed: 0, pending: 0, total: 0, channels: [] as Array<{ channel: string; status: string; cnt: number; last: string | null }> };
  }
  let sent = 0;
  let failed = 0;
  let pending = 0;
  let total = 0;
  const out: Array<{ channel: string; status: string; cnt: number; last: string | null }> = [];
  for (const c of channels) {
    const cnt = Number(c.cnt ?? 0);
    total += cnt;
    const s = String(c.status ?? "").toLowerCase();
    if (s === "sent" || s === "delivered") sent += cnt;
    else if (s === "failed" || s === "error") failed += cnt;
    else if (s === "pending" || s === "queued") pending += cnt;
    out.push({
      channel: c.channel,
      status: c.status,
      cnt,
      last: c.last_dispatch ?? null,
    });
  }
  return { sent, failed, pending, total, channels: out };
}

/**
 * Spend totals for last 30 days across all clients in divisionsAndClients.
 */
export function summarizeSpend(clients: DashboardData["divisionsAndClients"]) {
  if (!Array.isArray(clients)) {
    return { totalSpend: 0, totalConv: 0, avgCpa: 0, active: 0, paused: 0 };
  }
  let totalSpend = 0;
  let totalConv = 0;
  let cpaSum = 0;
  let cpaCount = 0;
  let active = 0;
  let paused = 0;
  for (const c of clients) {
    if (c.status === "active") active += 1;
    if (c.adsPaused) paused += 1;
    const k = c.kpi;
    if (!k) continue;
    totalSpend += Number(k.spend30d ?? 0);
    totalConv += Number(k.conversions30d ?? 0);
    if (k.cpa30d != null && Number(k.cpa30d) > 0) {
      cpaSum += Number(k.cpa30d);
      cpaCount += 1;
    }
  }
  const avgCpa = cpaCount > 0 ? cpaSum / cpaCount : 0;
  return { totalSpend, totalConv, avgCpa, active, paused };
}

// ─── Queue endpoints ───────────────────────────────────────────────────────

/**
 * Fetch the brain queue (items generated by AI strategy).
 * Returns null on failure.
 */
export async function getBrainQueue(): Promise<BrainQueueResponse | null> {
  try {
    return await serverFetch<BrainQueueResponse>("/api/admin/queues/brain");
  } catch (err) {
    console.error("[admin] getBrainQueue failed:", err);
    return null;
  }
}

/**
 * Fetch the human queue (items needing Boss approval).
 * In practice mostly empty + large systemAlerts background noise.
 */
export async function getHumanQueue(): Promise<HumanQueueResponse | null> {
  try {
    return await serverFetch<HumanQueueResponse>("/api/admin/queues/human");
  } catch (err) {
    console.error("[admin] getHumanQueue failed:", err);
    return null;
  }
}

/**
 * Fetch the worker queue (executing + completed + failed items + workerHealth).
 */
export async function getWorkerQueue(): Promise<WorkerQueueResponse | null> {
  try {
    return await serverFetch<WorkerQueueResponse>("/api/admin/queues/worker");
  } catch (err) {
    console.error("[admin] getWorkerQueue failed:", err);
    return null;
  }
}

/**
 * Fetch the aggregate queue stats (small payload, 153B).
 */
export async function getQueuesStats(): Promise<QueuesAggregateResponse | null> {
  try {
    return await serverFetch<QueuesAggregateResponse>("/api/admin/queues/stats");
  } catch (err) {
    console.error("[admin] getQueuesStats failed:", err);
    return null;
  }
}

export async function getStaleTriage(): Promise<{ items: any[] } | null> {
  try {
    return await serverFetch<{ items: any[] }>("/api/admin/queues/stale-triage?staleHours=24");
  } catch (err) {
    console.error("[admin] getStaleTriage failed:", err);
    return null;
  }
}

export async function getStaleTriageClient(hours = 24): Promise<{ items: any[] } | null> {
  try {
    return await clientFetch<{ items: any[] }>(`/api/admin/queues/stale-triage?staleHours=${hours}`);
  } catch (err) {
    console.error("[admin] getStaleTriage (client) failed:", err);
    return null;
  }
}

/**
 * Fetch the dead-letter queue (failed strategy items awaiting human decision).
 *
 * BACKEND STATUS:
 * - GET /api/admin/queues/dead-letter exists (api-p2-routes.js:1881) but
 *   SELECT references a `client_name` column that doesn't exist — backend will
 *   throw on first row. Tolerated here by catching and falling back to the
 *   supervision endpoint.
 * - GET /api/admin/supervision/dead-letters (api-p2-routes.js:1855) is wider
 *   (includes failed + rejected) but doesn't have the bug.
 *
 * Server-side: uses serverFetch (admin cookie auto-forwarded).
 */
export async function getDeadLetter(): Promise<DeadLetterResponse | null> {
  try {
    const r = await serverFetch<DeadLetterResponse>(
      "/api/admin/supervision/dead-letters",
    );
    if (r?.items) {
      return {
        ...r,
        source: "supervision",
        timestamp: r.timestamp || new Date().toISOString(),
      };
    }
    return r;
  } catch (err) {
    console.error("[admin] getDeadLetter (supervision) failed:", err);
    // Fallback to the buggy queue endpoint — may also fail
    try {
      const r2 = await serverFetch<DeadLetterResponse>(
        "/api/admin/queues/dead-letter",
      );
      return { ...r2, source: "queues" };
    } catch (err2) {
      console.error("[admin] getDeadLetter (queues) failed:", err2);
      return { items: [], total: 0, source: "empty" };
    }
  }
}

/**
 * Client-side wrapper for use in client components (after router.refresh).
 */
export async function getDeadLetterClient(): Promise<DeadLetterResponse | null> {
  try {
    const r = await clientFetch<DeadLetterResponse>(
      "/api/admin/supervision/dead-letters",
    );
    if (r?.items) {
      return { ...r, source: "supervision" };
    }
    return r;
  } catch (err) {
    console.error("[admin] getDeadLetterClient failed:", err);
    return { items: [], total: 0, source: "empty" };
  }
}

/**
 * POST /api/admin/queues/dead-letter/:id/retry — reset a DLQ item back to proposed.
 * Backend: api-p2-routes.js → clears dead_letter_reason, resets failure_count,
 * writes audit JSON to last_result.
 */
export async function retryDeadLetterItem(
  id: number | string,
  note?: string,
): Promise<{ ok: boolean; error?: string; note?: string }> {
  try {
    const r = await clientFetch<{ ok?: boolean; error?: string }>(
      `/api/admin/queues/dead-letter/${id}/retry`,
      { method: "POST", body: { note: note || "" }, passthrough: true },
    );
    if (r?.error) return { ok: false, error: r.error };
    return { ok: r?.ok !== false };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * POST /api/admin/queues/dead-letter/:id/requeue-{target} — route DLQ item
 * back to the human or brain queue. Backend blocks HIGH/CRITICAL → brain (422).
 */
export async function requeueDeadLetterItem(
  id: number | string,
  target: "human" | "brain",
  note?: string,
): Promise<{ ok: boolean; error?: string; code?: string; note?: string }> {
  try {
    const r = await clientFetch<{ ok?: boolean; error?: string; code?: string }>(
      `/api/admin/queues/dead-letter/${id}/requeue-${target}`,
      { method: "POST", body: { note: note || "" }, passthrough: true },
    );
    if (r?.error) return { ok: false, error: r.error, code: r.code };
    return { ok: r?.ok !== false };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * POST /api/admin/queues/dead-letter/:id/dismiss — mark DLQ item resolved/rejected.
 */
export async function dismissDeadLetterItem(
  id: number | string,
  reason?: string,
): Promise<{ ok: boolean; error?: string; note?: string }> {
  try {
    const r = await clientFetch<{ ok?: boolean; error?: string }>(
      `/api/admin/queues/dead-letter/${id}/dismiss`,
      { method: "POST", body: { note: reason || "" }, passthrough: true },
    );
    if (r?.error) return { ok: false, error: r.error };
    return { ok: r?.ok !== false };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * POST /api/admin/queues/dead-letter/bulk — apply one DLQ action to many items.
 * Returns per-item results + failures for partial-success visibility.
 */
export async function bulkDlqAction(
  action: "retry" | "requeue_human" | "requeue_brain" | "dismiss",
  itemIds: Array<number | string>,
  note?: string,
): Promise<{
  ok: boolean;
  success: number;
  failed: number;
  results: Array<{ id: number | string; ok: boolean }>;
  failures: Array<{ id: number | string; ok: boolean; error: string; code?: string }>;
}> {
  try {
    const r = await clientFetch<{
      ok?: boolean;
      success?: number;
      failed?: number;
      results?: Array<{ id: number | string; ok: boolean }>;
      failures?: Array<{ id: number | string; ok: boolean; error: string; code?: string }>;
    }>(`/api/admin/queues/dead-letter/bulk`, {
      method: "POST",
      body: { action, items: itemIds.map((id) => ({ id: Number(id) })), note: note || "" },
      passthrough: true,
    });
    return {
      ok: r?.ok !== false,
      success: r?.success ?? 0,
      failed: r?.failed ?? 0,
      results: r?.results ?? [],
      failures: r?.failures ?? [],
    };
  } catch (err) {
    return {
      ok: false,
      success: 0,
      failed: itemIds.length,
      results: [],
      failures: itemIds.map((id) => ({
        id,
        ok: false,
        error: err instanceof Error ? err.message : "unknown",
      })),
    };
  }
}

/**
 * Group brain queue items by action_area for top-N display.
 */
export function topBrainAreas(items: BrainQueueItem[] | undefined, n = 5) {
  const list = items || [];
  const groups = new Map<
    string,
    {
      action_area: string;
      count: number;
      pending: number;
      autoEligible: number;
      risk: "low" | "medium" | "high" | "critical" | string;
    }
  >();
  for (const item of list) {
    const key = item.action_area || "other";
    if (!groups.has(key)) {
      groups.set(key, {
        action_area: key,
        count: 0,
        pending: 0,
        autoEligible: 0,
        risk: item.risk_level || "low",
      });
    }
    const g = groups.get(key)!;
    g.count += 1;
    if (item.approval_status === "pending" || item.status === "proposed") g.pending += 1;
    if (item.auto_approve_eligible) g.autoEligible += 1;
    // Promote group risk to highest seen
    const order: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };
    if ((order[item.risk_level || "low"] || 0) > (order[g.risk] || 0)) {
      g.risk = item.risk_level || "low";
    }
  }
  return Array.from(groups.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, n);
}

/**
 * Summarize worker health into healthy/warning/stale/errored buckets.
 */
export function summarizeWorkerHealth(entries: WorkerHealthEntry[] | undefined) {
  const list = entries || [];
  const counts = {
    total: list.length,
    healthy: 0,
    warning: 0,
    stale: 0,
    errored: 0,
    disabled: 0,
    never: 0,
    other: 0,
  };
  for (const w of list) {
    const s = String(w.status || "").toLowerCase();
    if (s === "success") counts.healthy += 1;
    else if (s === "stale") counts.stale += 1;
    else if (s === "disabled") counts.disabled += 1;
    else if (s === "error" || s === "failed" || s === "failure") counts.errored += 1;
    else if (s === "" || s == null) counts.never += 1;
    else counts.other += 1;
  }
  return counts;
}

/**
 * POST /api/admin/queues/:id/approve — approve a single queue item.
 * Returns { ok, error? }. Admin cookie is auto-forwarded by clientFetch.
 */
export async function approveQueueItem(
  id: number | string,
  note?: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await clientFetch<{ ok?: boolean; error?: string }>(
      `/api/admin/queues/${id}/approve`,
      {
        method: "POST",
        body: { note: note || "approved" },
      },
    );
    if (r?.error) return { ok: false, error: r.error };
    return { ok: r?.ok !== false };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * POST /api/admin/queues/reject/:id — reject a single queue item.
 * Returns { ok, error? }.
 */
export async function rejectQueueItem(
  id: number | string,
  reason?: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await clientFetch<{ ok?: boolean; error?: string }>(
      `/api/admin/queues/reject/${id}`,
      {
        method: "POST",
        body: { reason: reason || "" },
      },
    );
    if (r?.error) return { ok: false, error: r.error };
    return { ok: r?.ok !== false };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * POST /api/admin/winning-recommendations/:id/apply — mark recommendation applied.
 * Only works while status='pending'.
 */
export async function applyWinningRecommendation(
  id: number | string,
  note?: string,
): Promise<{ ok: boolean; status?: string; error?: string }> {
  try {
    const r = await clientFetch<{ ok?: boolean; status?: string; error?: string }>(
      `/api/admin/winning-recommendations/${id}/apply`,
      { method: "POST", body: { note: note || "" } },
    );
    if (r?.error) return { ok: false, error: r.error };
    return { ok: true, status: r?.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "unknown" };
  }
}

/**
 * POST /api/admin/winning-recommendations/:id/skip — mark recommendation skipped.
 * Only works while status='pending'.
 */
export async function skipWinningRecommendation(
  id: number | string,
  reason?: string,
): Promise<{ ok: boolean; status?: string; error?: string }> {
  try {
    const r = await clientFetch<{ ok?: boolean; status?: string; error?: string }>(
      `/api/admin/winning-recommendations/${id}/skip`,
      { method: "POST", body: { reason: reason || "" } },
    );
    if (r?.error) return { ok: false, error: r.error };
    return { ok: true, status: r?.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "unknown" };
  }
}

/**
 * POST /api/admin/winning-recommendations/:id/action — direct action
 * (pause / scale_up / scale_down). Touches money → always queue_type='human',
 * approval_status='pending'. Boss approves at /admin/queues.
 */
export async function winningDirectAction(
  id: number | string,
  payload: {
    action: "pause" | "scale_up" | "scale_down";
    campaign_id?: string;
    campaign_name?: string;
    value?: number;
    note?: string;
  },
): Promise<{ ok: boolean; queue_item_id?: number; message?: string; error?: string }> {
  try {
    const r = await clientFetch<{
      ok?: boolean;
      queue_item_id?: number;
      message?: string;
      error?: string;
    }>(`/api/admin/winning-recommendations/${id}/action`, {
      method: "POST",
      body: payload,
    });
    if (r?.error) return { ok: false, error: r.error };
    return {
      ok: true,
      queue_item_id: r?.queue_item_id,
      message: r?.message,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "unknown" };
  }
}

/**
 * GET /api/admin/winning-recommendations/:id/queue-items — queue items
 * spawned from this winning rec (apply + direct actions).
 * Shows status flow: proposed → executing → done/failed, and learning
 * metric (metric_value_before/after/delta_pct).
 */
export async function getWinningQueueItems(
  id: number | string,
): Promise<{
  ok: boolean;
  summary?: {
    total: number;
    pending_approval: number;
    auto_worker: number;
    done: number;
    failed: number;
    with_metric_after: number;
  };
  items?: Array<{
    id: number;
    client_id: string;
    action_area: string;
    priority: string;
    recommendation: string;
    status: string;
    approval_status: string;
    queue_type: string;
    primary_metric: string | null;
    metric_value_before: number | null;
    metric_value_after: number | null;
    metric_delta_pct: number | null;
    metric_status: string | null;
    execution_output: string | null;
    last_result: string | null;
    last_run_at: string | null;
    worker_completed_at: string | null;
  }>;
  error?: string;
}> {
  try {
    const r = await clientFetch<{
      ok?: boolean;
      summary?: {
        total: number;
        pending_approval: number;
        auto_worker: number;
        done: number;
        failed: number;
        with_metric_after: number;
      };
      items?: Array<{
        id: number;
        client_id: string;
        action_area: string;
        priority: string;
        recommendation: string;
        status: string;
        approval_status: string;
        queue_type: string;
        primary_metric: string | null;
        metric_value_before: number | null;
        metric_value_after: number | null;
        metric_delta_pct: number | null;
        metric_status: string | null;
        execution_output: string | null;
        last_result: string | null;
        last_run_at: string | null;
        worker_completed_at: string | null;
      }>;
      error?: string;
    }>(`/api/admin/winning-recommendations/${id}/queue-items`);
    if (r?.error) return { ok: false, error: r.error };
    return { ok: true, summary: r?.summary, items: r?.items || [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "unknown" };
  }
}

/**
 * POST /api/admin/queues/bulk — bulk approve/reject queue items.
 * Backend module (backend/modules/queues) accepts BOTH:
 *   - { items: [{ id, source_type? }], action, note|reason }
 *   - { ids: [1,2,3], action, reason }
 * We send the explicit `items` shape with numeric IDs since source_type is
 * resolved server-side from the queue id.
 * Returns { ok, count, error? }.
 */
export async function bulkQueueAction(
  action: "approve" | "reject",
  itemIds: Array<number | string>,
  reason?: string,
): Promise<{ ok: boolean; count?: number; error?: string }> {
  try {
    const items = itemIds.map((id) => ({ id: Number(id) }));
    const r = await clientFetch<{
      ok?: boolean;
      count?: number;
      error?: string;
    }>(`/api/admin/queues/bulk`, {
      method: "POST",
      body: { action, items, reason },
    });
    if (r?.error) return { ok: false, error: r.error };
    return { ok: r?.ok !== false, count: r?.count };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

// ============================================================================
// ALERTS (system_events + competitive-alerts)
// ============================================================================

import type {
  SystemAlertsResponse,
  CompetitiveAlertsResponse,
  AlertSummaryResponse,
  AlertCountResponse,
  AlertTypeDistribution,
  SystemAlertItem,
  CompetitiveAlertItem,
  AlertsAggregate,
} from "./types";

/**
 * GET /api/admin/alerts — full list of system_events.
 * Returns null on error so callers can render graceful empty state.
 */
export async function getSystemAlerts(): Promise<SystemAlertsResponse | null> {
  try {
    return await serverFetch<SystemAlertsResponse>("/api/admin/alerts");
  } catch (err) {
    console.error("[admin] getSystemAlerts failed:", err);
    return null;
  }
}

/**
 * GET /api/admin/competitive-alerts — competitive/SEO alerts.
 */
export async function getCompetitiveAlerts(): Promise<CompetitiveAlertsResponse | null> {
  try {
    return await serverFetch<CompetitiveAlertsResponse>(
      "/api/admin/competitive-alerts",
    );
  } catch (err) {
    console.error("[admin] getCompetitiveAlerts failed:", err);
    return null;
  }
}

/**
 * GET /api/admin/alerts/summary — grouped by level.
 */
export async function getAlertsSummary(): Promise<AlertSummaryResponse | null> {
  try {
    return await serverFetch<AlertSummaryResponse>("/api/admin/alerts/summary");
  } catch (err) {
    console.error("[admin] getAlertsSummary failed:", err);
    return null;
  }
}

/**
 * GET /api/admin/alerts/count — quick count (open only).
 */
export async function getAlertsCount(): Promise<number> {
  try {
    const r = await serverFetch<AlertCountResponse>("/api/admin/alerts/count");
    return r?.count ?? 0;
  } catch (err) {
    console.error("[admin] getAlertsCount failed:", err);
    return 0;
  }
}

/**
 * GET /api/admin/notifications/alert-types — distribution of alert types.
 */
export async function getAlertTypeDistribution(): Promise<AlertTypeDistribution> {
  try {
    const r = await serverFetch<AlertTypeDistribution>(
      "/api/admin/notifications/alert-types",
    );
    return r ?? [];
  } catch (err) {
    console.error("[admin] getAlertTypeDistribution failed:", err);
    return [];
  }
}

/**
 * Group system alerts by severity.
 */
export function groupAlertsBySeverity(items: SystemAlertItem[] | undefined) {
  const list = items || [];
  const counts = { critical: 0, warning: 0, info: 0, urgent: 0, other: 0 };
  const keys = ["critical", "warning", "info", "urgent"] as const;
  type CountKey = (typeof keys)[number];
  const isCountKey = (k: string): k is CountKey =>
    (keys as readonly string[]).includes(k);
  for (const a of list) {
    const s = String(a.severity || "").toLowerCase();
    if (isCountKey(s)) {
      counts[s] += 1;
    } else {
      counts.other += 1;
    }
  }
  return counts;
}

/**
 * Group system alerts by status (open vs resolved).
 */
export function groupAlertsByStatus(items: SystemAlertItem[] | undefined) {
  const list = items || [];
  const counts = { open: 0, resolved: 0, acknowledged: 0, other: 0 };
  const keys = ["open", "resolved", "acknowledged"] as const;
  type CountKey = (typeof keys)[number];
  const isCountKey = (k: string): k is CountKey =>
    (keys as readonly string[]).includes(k);
  for (const a of list) {
    const s = String(a.status || "").toLowerCase();
    if (isCountKey(s)) {
      counts[s] += 1;
    } else {
      counts.other += 1;
    }
  }
  return counts;
}

/**
 * Group system alerts by event_type — top N.
 */
export function topAlertTypes(
  items: SystemAlertItem[] | undefined,
  n = 6,
) {
  const list = items || [];
  const groups = new Map<string, number>();
  for (const a of list) {
    groups.set(a.event_type, (groups.get(a.event_type) || 0) + 1);
  }
  return Array.from(groups.entries())
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, n);
}

/**
 * Group system alerts by source.
 */
export function topAlertSources(
  items: SystemAlertItem[] | undefined,
  n = 5,
) {
  const list = items || [];
  const groups = new Map<string, number>();
  for (const a of list) {
    const s = a.source || "unknown";
    groups.set(s, (groups.get(s) || 0) + 1);
  }
  return Array.from(groups.entries())
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, n);
}

/**
 * Group competitive alerts by alert_type.
 */
export function topCompetitiveTypes(
  items: CompetitiveAlertItem[] | undefined,
  n = 5,
) {
  const list = items || [];
  const groups = new Map<string, number>();
  for (const a of list) {
    groups.set(a.alert_type, (groups.get(a.alert_type) || 0) + 1);
  }
  return Array.from(groups.entries())
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, n);
}

/**
 * Compose an aggregate view of all alert data for KPI cards.
 */
export function aggregateAlerts(
  system: SystemAlertsResponse | null,
  competitive: CompetitiveAlertsResponse | null,
  byType: AlertTypeDistribution,
): AlertsAggregate {
  const sys = system?.alerts || [];
  const sev = groupAlertsBySeverity(sys);
  const stat = groupAlertsByStatus(sys);
  return {
    total: sys.length,
    open: stat.open,
    resolved: stat.resolved,
    critical: sev.critical,
    warning: sev.warning,
    byType: (byType || []).slice(0, 8).map((b) => ({
      type: b.alertType,
      count: b.count,
    })),
    bySeverity: Object.entries(sev)
      .filter(([k]) => k !== "other")
      .map(([severity, count]) => ({ severity, count: count as number })),
    topSources: topAlertSources(sys, 5),
  };
}

// ============================================================================
// ALERTS — action side (client-only, runs in the browser)
// ============================================================================

/**
 * POST /api/admin/alerts/:id/dismiss — mark a system alert as resolved.
 * Returns the suggested worker (if any) from EVENT_TYPE_WORKER_MAP.
 */
export async function dismissAlert(
  alertId: number | string,
): Promise<{
  ok: boolean;
  error?: string;
  suggestedWorker?: string | null;
  eventType?: string | null;
}> {
  try {
    const r = await clientFetch<{
      success?: boolean;
      error?: string;
      suggestedWorker?: string | null;
      eventType?: string | null;
    }>(`/api/admin/alerts/${alertId}/dismiss`, {
      method: "POST",
    });
    return {
      ok: r?.success !== false && !r?.error,
      error: r?.error,
      suggestedWorker: r?.suggestedWorker ?? null,
      eventType: r?.eventType ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

// ============================================================================
// P0-11: Alerts action suite — acknowledge / snooze / resolve / reopen / bulk
// ============================================================================

/**
 * POST /api/admin/alerts/:id/acknowledge
 * Marks alert as "seen & being investigated".
 */
export async function acknowledgeAlert(
  alertId: number | string,
  opts: { note?: string; by?: string } = {},
): Promise<{ ok: boolean; error?: string; acknowledged_at?: string }> {
  try {
    const r = await clientFetch<{
      success?: boolean;
      error?: string;
      acknowledged_at?: string;
    }>(`/api/admin/alerts/${alertId}/acknowledge`, {
      method: "POST",
      body: { note: opts.note ?? "", by: opts.by ?? "admin" },
      passthrough: true,
    });
    return {
      ok: r?.success === true && !r?.error,
      error: r?.error,
      acknowledged_at: r?.acknowledged_at,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * POST /api/admin/alerts/:id/snooze
 * Hides alert from default list until `snoozed_until`. hours cap = 168 (1 week).
 */
export async function snoozeAlert(
  alertId: number | string,
  hours: number = 1,
): Promise<{ ok: boolean; error?: string; snoozed_until?: string; hours?: number }> {
  try {
    const safeHours = Math.min(Math.max(Number(hours) || 1, 1), 168);
    const r = await clientFetch<{
      success?: boolean;
      error?: string;
      snoozed_until?: string;
      hours?: number;
    }>(`/api/admin/alerts/${alertId}/snooze`, {
      method: "POST",
      body: { hours: safeHours },
      passthrough: true,
    });
    return {
      ok: r?.success === true && !r?.error,
      error: r?.error,
      snoozed_until: r?.snoozed_until,
      hours: r?.hours,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * POST /api/admin/alerts/:id/resolve-with-note
 * Closes alert + captures why/how. `note` is required by the server.
 */
export async function resolveAlert(
  alertId: number | string,
  note: string,
  opts: { by?: string } = {},
): Promise<{ ok: boolean; error?: string; resolved_at?: string; resolution_note?: string }> {
  try {
    const safeNote = String(note || "").trim();
    if (!safeNote) {
      return { ok: false, error: "note wajib diisi." };
    }
    const r = await clientFetch<{
      success?: boolean;
      error?: string;
      resolved_at?: string;
      resolution_note?: string;
    }>(`/api/admin/alerts/${alertId}/resolve-with-note`, {
      method: "POST",
      body: { note: safeNote, by: opts.by ?? "admin" },
      passthrough: true,
    });
    return {
      ok: r?.success === true && !r?.error,
      error: r?.error,
      resolved_at: r?.resolved_at,
      resolution_note: r?.resolution_note,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * POST /api/admin/alerts/:id/reopen
 * Reverts a resolved alert back to open state.
 */
export async function reopenAlert(
  alertId: number | string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await clientFetch<{
      success?: boolean;
      error?: string;
    }>(`/api/admin/alerts/${alertId}/reopen`, {
      method: "POST",
      body: {},
      passthrough: true,
    });
    return {
      ok: r?.success === true && !r?.error,
      error: r?.error,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * POST /api/admin/alerts/bulk
 * Applies the same action to many alert ids at once.
 * action: 'dismiss' | 'acknowledge' | 'snooze' | 'reopen'
 * items: array of numbers (id) OR {id, hours?} objects.
 */
export async function bulkAlertAction(
  action: "dismiss" | "acknowledge" | "snooze" | "reopen",
  items: Array<number | { id: number; hours?: number }>,
  opts: { note?: string; by?: string } = {},
): Promise<{
  ok: boolean;
  error?: string;
  total?: number;
  succeeded?: number;
  failed?: number;
  results?: Array<{ id: number; action: string }>;
  failures?: Array<{ id: number | null; error: string }>;
}> {
  try {
    if (!["dismiss", "acknowledge", "snooze", "reopen"].includes(action)) {
      return { ok: false, error: "action tidak valid." };
    }
    const normalized = items.map((it) =>
      typeof it === "number" ? { id: it } : { id: Number(it?.id || 0), hours: it?.hours },
    ).filter((it) => Number.isFinite(it.id) && it.id > 0);
    if (!normalized.length) {
      return { ok: false, error: "items wajib diisi." };
    }
    const r = await clientFetch<{
      success?: boolean;
      error?: string;
      total?: number;
      succeeded?: number;
      failed?: number;
      results?: Array<{ id: number; action: string }>;
      failures?: Array<{ id: number | null; error: string }>;
    }>(`/api/admin/alerts/bulk`, {
      method: "POST",
      body: {
        action,
        items: normalized,
        note: opts.note ?? "",
        by: opts.by ?? "admin",
      },
      passthrough: true,
    });
    return {
      ok: r?.success === true && !r?.error,
      error: r?.error,
      total: r?.total,
      succeeded: r?.succeeded,
      failed: r?.failed,
      results: r?.results,
      failures: r?.failures,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * GET /api/admin/alerts/recent?limit=N
 * Returns the latest N alerts (no hours filter, no severity filter).
 */
export async function getRecentAlerts(
  limit: number = 20,
): Promise<SystemAlertItem[]> {
  try {
    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const r = await clientFetch<{ alerts?: SystemAlertItem[]; count?: number }>(
      `/api/admin/alerts/recent?limit=${safeLimit}`,
      { passthrough: true },
    );
    return r?.alerts || [];
  } catch {
    return [];
  }
}

/**
 * GET /api/admin/alerts/types
 * Returns distinct event types with their counts (for filter dropdown).
 */
export async function getAlertTypesList(): Promise<
  Array<{ event_type: string; count: number; last_seen: string | null }>
> {
  try {
    const r = await clientFetch<{
      types?: Array<{ event_type: string; count: number; last_seen: string | null }>;
      count?: number;
    }>(`/api/admin/alerts/types`, { passthrough: true });
    return r?.types || [];
  } catch {
    return [];
  }
}

/**
 * POST /api/actions/run-task — run a maintenance task via executor.
 * Used by the contextual "Tindak" button for generic admin tasks.
 * Admin cookie is auto-forwarded by clientFetch.
 */
export async function runAdminTask(
  taskName: string,
): Promise<{ ok: boolean; error?: string; message?: string }> {
  try {
    const r = await clientFetch<{ message?: string; error?: string }>(
      "/api/actions/run-task",
      {
        method: "POST",
        body: { task: taskName },
      },
    );
    if (r?.error) {
      return { ok: false, error: r.error };
    }
    return { ok: true, message: r?.message };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * Map an alert.event_type to a list of contextual admin actions.
 * Each action includes { key, label, iconName, kind, payload } where:
 *   - kind === 'task' → triggers runAdminTask(payload.task)
 *   - kind === 'navigate' → calls onNavigate(payload.href)
 *   - kind === 'dismiss' → calls onDismiss()
 * Up to 3 actions per alert (1 primary contextual + client view + dismiss).
 */
export type AlertActionKind = "task" | "navigate" | "dismiss";

export interface AlertAction {
  key: string;
  label: string;
  iconName: "play" | "refresh" | "download" | "user" | "list" | "x" | "wrench" | "external";
  variant: "default" | "outline" | "ghost" | "destructive";
  kind: AlertActionKind;
  payload?: { task?: string; href?: string; alertId?: number | string };
  description?: string;
}

const ALERT_TASK_MAP: Record<string, { task: string; label: string; description: string }> = {
  fatal_uncaughtException: { task: "watchdog", label: "Restart watchdog", description: "Trigger watchdog to recover" },
  import_runtime_error: { task: "self-healing", label: "Run self-healing", description: "Auto-fix import error" },
  strategy_freshness_blocked: { task: "data-freshness-check", label: "Pull data terbaru", description: "Refresh data sources" },
  reconciliation_mismatch: { task: "reconciliation-daily", label: "Reconcile ulang", description: "Re-run reconciliation" },
  learning_stuck: { task: "ai-learning", label: "Trigger learning", description: "Re-trigger learning audit" },
  learning_retrigger_required: { task: "ai-learning", label: "Re-trigger learning", description: "Re-run learning job" },
  queue_sla_human_pending: { task: "queue-processor", label: "Process queue", description: "Run queue processor" },
  autonomous_fix_applied: { task: "self-healing", label: "Lihat fix", description: "Inspect autonomous fix" },
  cpa_spike: { task: "ads", label: "Re-audit ads", description: "Run ads audit" },
  roas_drop: { task: "ads", label: "Re-audit ads", description: "Run ads audit" },
  budget_depleted: { task: "ads", label: "Check budget", description: "Audit ads budget" },
  keyword_drop: { task: "seo", label: "Re-run SEO", description: "Re-run SEO worker" },
  indexing_failed: { task: "gsc", label: "Re-run GSC", description: "Re-run GSC indexer" },
  meta_cpa_spike: { task: "meta-ads", label: "Re-audit meta", description: "Run meta-ads audit" },
  dashboard_stale: { task: "dashboard-refresh", label: "Refresh dashboard", description: "Pull latest dashboard" },
  worker_stale: { task: "queue-processor", label: "Jalankan Manual", description: "Trigger queue processor to run stale worker" },
};

export function getAlertActions(
  alert: SystemAlertItem,
  opts: { includeClientLink?: boolean } = {},
): AlertAction[] {
  const actions: AlertAction[] = [];
  const type = alert.event_type;

  // 1. Primary contextual action (run worker / task)
  const taskMap = ALERT_TASK_MAP[type];
  if (taskMap) {
    actions.push({
      key: `task-${type}`,
      label: taskMap.label,
      iconName: type.includes("stuck") || type.includes("retrigger") ? "play" : "refresh",
      variant: "default",
      kind: "task",
      payload: { task: taskMap.task, alertId: alert.id },
      description: taskMap.description,
    });
  } else if (type === "credential_error") {
    actions.push({
      key: "credential-error",
      label: "Cek Credential",
      iconName: "wrench",
      variant: "default",
      kind: "navigate",
      payload: { href: "/admin/ops/credentials" },
      description: "Buka halaman credential untuk cek status",
    });
  } else if (type === "data_stale") {
    actions.push({
      key: "data-stale",
      label: "Pull Latest",
      iconName: "refresh",
      variant: "default",
      kind: "task",
      payload: { task: "data-freshness-check", alertId: alert.id },
      description: "Pull latest data from sources",
    });
  } else if (alert.source && alert.source !== "admin-dashboard" && alert.source !== "client-dashboard") {
    // Generic fallback: suggest running the source worker
    actions.push({
      key: `run-source-${alert.source}`,
      label: `Run ${alert.source}`,
      iconName: "wrench",
      variant: "outline",
      kind: "navigate",
      payload: { href: "/admin/workers" },
      description: `Open workers tab to debug ${alert.source}`,
    });
  }

  // 2. View client (if alert has client_id)
  if (opts.includeClientLink !== false && alert.client_id) {
    actions.push({
      key: `client-${alert.client_id}`,
      label: "Lihat client",
      iconName: "user",
      variant: "outline",
      kind: "navigate",
      payload: { href: "/admin/clients" },
      description: `Open clients page (${alert.client_id})`,
    });
  }

  // 3. View queue (if alert is queue-related)
  if (type.includes("queue") || type.includes("sla")) {
    actions.push({
      key: "view-queue",
      label: "Buka queue",
      iconName: "list",
      variant: "outline",
      kind: "navigate",
      payload: { href: "/admin/queues" },
      description: "Open queue approval page",
    });
  }

  return actions;
}

// ============================================================================
// CLIENTS
// ============================================================================

import type {
  ClientsListResponse,
  ClientRow,
  ClientRowBasic,
  ClientsAggregate,
} from "./types";

/**
 * GET /api/admin/clients — basic list (no KPI).
 */
export async function getClientsBasic(): Promise<ClientRowBasic[]> {
  try {
    const r = await serverFetch<ClientsListResponse>("/api/admin/clients");
    return r?.clients || [];
  } catch (err) {
    console.error("[admin] getClientsBasic failed:", err);
    return [];
  }
}

/**
 * GET /api/admin/clients/:id — single client detail.
 */
export async function getClientDetail(
  clientId: string,
): Promise<ClientRowBasic | null> {
  try {
    return await serverFetch<ClientRowBasic>(`/api/admin/clients/${clientId}`);
  } catch (err) {
    console.error("[admin] getClientDetail failed:", err);
    return null;
  }
}

export async function getClientDataStatus(
  clientId: string,
): Promise<ClientDataStatusResponse | null> {
  try {
    const r = await serverFetch<{ status: ClientDataStatusResponse }>(
      `/api/admin/clients/${clientId}/data-status`,
    );
    return r?.status || null;
  } catch (err) {
    console.error("[admin] getClientDataStatus failed:", err);
    return null;
  }
}

export async function getClientCompleteness(
  clientId: string,
): Promise<ClientCompletenessResponse | null> {
  try {
    return await serverFetch<ClientCompletenessResponse>(
      `/api/admin/clients/${clientId}/completeness`,
    );
  } catch (err) {
    console.error("[admin] getClientCompleteness failed:", err);
    return null;
  }
}

export async function getClientAdsDetail(
  clientId: string,
): Promise<AdsDetailResponse | null> {
  try {
    return await serverFetch<AdsDetailResponse>(
      `/api/admin/clients/${clientId}/ads-detail`,
    );
  } catch (err) {
    console.error("[admin] getClientAdsDetail failed:", err);
    return null;
  }
}

export async function getClientSeoDetail(
  clientId: string,
): Promise<SeoDetailResponse | null> {
  try {
    return await serverFetch<SeoDetailResponse>(
      `/api/admin/clients/${clientId}/seo-detail`,
    );
  } catch (err) {
    console.error("[admin] getClientSeoDetail failed:", err);
    return null;
  }
}

export async function getClientAiInsights(
  clientId: string,
): Promise<AiInsightsResponse | null> {
  try {
    return await serverFetch<AiInsightsResponse>(
      `/api/admin/clients/${clientId}/ai-insights`,
    );
  } catch (err) {
    console.error("[admin] getClientAiInsights failed:", err);
    return null;
  }
}

export async function getClientWorkers(
  clientId: string,
): Promise<WorkerStatusRow[]> {
  try {
    const r = await serverFetch<WorkerStatusRow[]>(
      `/api/admin/clients/${clientId}/workers`,
    );
    return Array.isArray(r) ? r : [];
  } catch (err) {
    console.error("[admin] getClientWorkers failed:", err);
    return [];
  }
}

export async function getClientArticles(
  clientId: string,
): Promise<ClientArticlesResponse | null> {
  try {
    return await serverFetch<ClientArticlesResponse>(
      `/api/admin/clients/${clientId}/articles`,
    );
  } catch (err) {
    console.error("[admin] getClientArticles failed:", err);
    return null;
  }
}

export async function syncClientAds(
  clientId: string,
  daysBack?: number,
): Promise<any | null> {
  try {
    return await clientFetch(`/api/admin/clients/${clientId}/sync-ads`, {
      method: "POST",
      body: JSON.stringify({ daysBack: daysBack ?? 30 }),
    });
  } catch (err) {
    console.error("[admin] syncClientAds failed:", err);
    return null;
  }
}

export async function triggerClientAiLearn(
  clientId: string,
): Promise<any | null> {
  try {
    return await clientFetch(`/api/admin/clients/${clientId}/ai-learn`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  } catch (err) {
    console.error("[admin] triggerClientAiLearn failed:", err);
    return null;
  }
}

/**
 * GET /api/admin/clients/:id/credentials — list of OAuth/credential rows for client.
 */
export interface ClientCredentialRow {
  id?: number;
  platform: string;
  account_id?: string | null;
  google_email?: string | null;
  is_valid?: number | null;
  is_active?: number | null;
  checked_at?: string | null;
  updated_at?: string | null;
  last_checked_at?: string | null;
  last_error?: string | null;
  notes?: string | null;
}

export async function getClientCredentials(
  clientId: string,
): Promise<ClientCredentialRow[]> {
  try {
    const r = await serverFetch<{ credentials?: ClientCredentialRow[] }>(
      `/api/admin/clients/${clientId}/credentials`,
    );
    return Array.isArray(r?.credentials) ? r.credentials : [];
  } catch (err) {
    console.error("[admin] getClientCredentials failed:", err);
    return [];
  }
}

/**
 * GET /api/admin/clients/:id/drive — provisioned Drive folders per division.
 */
export interface ClientDriveLink {
  name: string;
  folder_id?: string | null;
  division: string;
}

export interface ClientDriveResponse {
  ok?: boolean;
  links?: ClientDriveLink[];
}

export async function getClientDrive(
  clientId: string,
): Promise<ClientDriveResponse | null> {
  try {
    return await serverFetch<ClientDriveResponse>(
      `/api/admin/clients/${clientId}/drive`,
    );
  } catch (err) {
    console.error("[admin] getClientDrive failed:", err);
    return null;
  }
}

export async function pauseClientCampaign(
  clientId: string,
  campaignId: string,
  status: "pause" | "resume",
  dryRun = false,
): Promise<any | null> {
  try {
    return await clientFetch(
      `/api/admin/clients/${clientId}/campaigns/${campaignId}/status`,
      {
        method: "POST",
        body: JSON.stringify({ status, dryRun }),
      },
    );
  } catch (err) {
    console.error("[admin] pauseClientCampaign failed:", err);
    return null;
  }
}

export async function testClientCredential(
  credentialId: string,
): Promise<any | null> {
  try {
    return await clientFetch(`/api/admin/credentials/${credentialId}/test`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  } catch (err) {
    console.error("[admin] testClientCredential failed:", err);
    return null;
  }
}

export async function setClientKpi(
  clientId: string,
  kpi: { name: string; target: number; period_days: number },
): Promise<any | null> {
  try {
    return await clientFetch(`/api/admin/clients/${clientId}/kpi`, {
      method: "POST",
      body: JSON.stringify(kpi),
    });
  } catch (err) {
    console.error("[admin] setClientKpi failed:", err);
    return null;
  }
}

/**
 * GET /api/admin/dashboard — extract divisionsAndClients (rich rows).
 * This is the canonical "rich clients" payload (KPI + connectivity).
 */
export async function getClientsRich(): Promise<ClientRow[]> {
  try {
    const r = await serverFetch<{ divisionsAndClients?: ClientRow[] }>(
      "/api/admin/dashboard",
    );
    return r?.divisionsAndClients || [];
  } catch (err) {
    console.error("[admin] getClientsRich failed:", err);
    return [];
  }
}

/**
 * Format IDR currency (Indonesian Rupiah).
 */
export function formatIdr(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n === 0) return "Rp 0";
  if (n < 1000) return `Rp ${n.toFixed(0)}`;
  if (n < 1_000_000) return `Rp ${(n / 1000).toFixed(1)}K`;
  if (n < 1_000_000_000) return `Rp ${(n / 1_000_000).toFixed(2)}M`;
  return `Rp ${(n / 1_000_000_000).toFixed(2)}B`;
}

/**
 * Compose aggregate KPIs across all clients.
 */
export function aggregateClients(clients: ClientRow[]): ClientsAggregate {
  const list = clients || [];
  let totalSpend = 0;
  let totalConv = 0;
  let cpaSum = 0;
  let cpaCount = 0;
  let healthSum = 0;
  let healthCount = 0;
  let anyPaused = false;
  let topSpender: ClientRow | null = null;
  let mostServices: ClientRow | null = null;

  for (const c of list) {
    if (c.adsPaused) anyPaused = true;
    const k = c.kpi || {};
    if (k.spend30d) totalSpend += k.spend30d;
    if (k.conversions30d) totalConv += k.conversions30d;
    if (k.cpa30d != null) {
      cpaSum += k.cpa30d;
      cpaCount += 1;
    }
    if (k.businessHealthScore != null) {
      healthSum += k.businessHealthScore;
      healthCount += 1;
    }
    if (!topSpender || (k.spend30d || 0) > (topSpender.kpi?.spend30d || 0)) {
      topSpender = c;
    }
    if (
      !mostServices ||
      (c.services?.length || 0) > (mostServices.services?.length || 0)
    ) {
      mostServices = c;
    }
  }

  return {
    total: list.length,
    active: list.filter((c) => c.status === "active").length,
    pending: list.filter((c) => c.status === "pending").length,
    paused: anyPaused,
    totalSpend30d: totalSpend,
    totalConversions30d: totalConv,
    avgCpa: cpaCount > 0 ? cpaSum / cpaCount : null,
    avgHealth: healthCount > 0 ? healthSum / healthCount : null,
    topSpender,
    mostServices,
  };
}

/**
 * Format services array as a comma-separated string with display labels.
 */
const SERVICE_LABELS: Record<string, string> = {
  "google-ads": "Google Ads",
  "meta-ads": "Meta Ads",
  seo: "SEO",
  analytics: "Analytics",
  backlink: "Backlink",
  gsc: "GSC",
  wa: "WhatsApp",
  email: "Email",
};

export function formatServices(services: string[] | undefined): string[] {
  if (!services || services.length === 0) return [];
  return services.map((s) => SERVICE_LABELS[s] || s);
}

/**
 * Map business health score (0-100) to a tone.
 */
export function healthTone(
  score: number | null | undefined,
): "destructive" | "warning" | "secondary" | "default" {
  if (score == null) return "secondary";
  if (score >= 70) return "default";
  if (score >= 50) return "warning";
  return "destructive";
}

// ============================================================================
// WORKERS
// ============================================================================

import type {
  WorkersListResponse,
  WorkersStatusResponse,
  SupervisionResponse,
  WorkerItem,
  WorkerCategory,
  WorkersAggregate,
} from "./types";

/**
 * GET /api/admin/workers — main worker list with stats.
 * Use limit=500 to bypass default 100-row truncation.
 */
export async function getWorkersList(): Promise<WorkersListResponse | null> {
  try {
    return await serverFetch<WorkersListResponse>(
      "/api/admin/workers?limit=500",
    );
  } catch (err) {
    console.error("[admin] getWorkersList failed:", err);
    return null;
  }
}

/**
 * GET /api/admin/workers/status — simpler worker status.
 */
export async function getWorkersStatus(): Promise<WorkersStatusResponse | null> {
  try {
    return await serverFetch<WorkersStatusResponse>(
      "/api/admin/workers/status",
    );
  } catch (err) {
    console.error("[admin] getWorkersStatus failed:", err);
    return null;
  }
}

/**
 * GET /api/admin/supervision — supervision overview with healthScore.
 */
export async function getSupervision(): Promise<SupervisionResponse | null> {
  try {
    return await serverFetch<SupervisionResponse>("/api/admin/supervision");
  } catch (err) {
    console.error("[admin] getSupervision failed:", err);
    return null;
  }
}

/**
 * Categorize a single worker into UI categories.
 *
 * Silent-fail detection (priority order):
 *  1. cron_consecutive_errors >= 3  → SILENT_FAIL (gateway is the source of truth)
 *  2. consecutive_failures >= 3     → SILENT_FAIL (DB-supervisor escalated)
 *  3. status === 'error' AND consecutive_failures >= 1 → SILENT_FAIL (worker is erroring repeatedly)
 *  4. status === 'error' AND last_run is recent but last_success is null → SILENT_FAIL
 *  5. status === 'error' → WARNING (one-off error, escalating)
 */
export function categorizeWorker(w: WorkerItem): WorkerCategory {
  // Disabled is always first — manually or auto-disabled.
  if (w.disabled_at) return "DISABLED";

  // Never-run: no execution history at all.
  if (!w.last_run && !w.last_success) return "NEVER_RUN";

  // Stale: explicitly marked stale or auto-marked for lack of recent success.
  if (w.status === "stale" || w.last_stale_marked_at) return "STALE";

  const dbFails = w.consecutive_failures || 0;
  const cronFails = typeof w.cron_consecutive_errors === "number" ? w.cron_consecutive_errors : 0;

  // Silent-fail: high failure count (gateway OR DB) — worker claims to run but keeps failing.
  if (cronFails >= 3) return "SILENT_FAIL";
  if (dbFails >= 3) return "SILENT_FAIL";
  if (w.status === "error" && dbFails >= 1) return "SILENT_FAIL";

  // Warning: lower-tier signals.
  if (w.status === "error") return "WARNING";
  if (dbFails > 0) return "WARNING";
  if (cronFails > 0) return "WARNING";
  if (w.cron_last_status && w.cron_last_status !== "ok" && w.cron_last_status !== "success") {
    return "WARNING";
  }

  // Healthy.
  if (w.status === "success" || w.status === "idle" || w.status === "active") {
    return "HEALTHY";
  }

  // Fallback: unknown state — treat as warning so it surfaces in needs-attention.
  return "WARNING";
}

/**
 * Aggregate workers by category.
 */
export function aggregateWorkers(
  workers: WorkerItem[],
): WorkersAggregate {
  const agg: WorkersAggregate = {
    total: workers.length,
    healthy: 0,
    warning: 0,
    silentFail: 0,
    neverRun: 0,
    disabled: 0,
    stale: 0,
    needsAttention: [],
  };

  for (const w of workers) {
    const cat = categorizeWorker(w);
    if (cat === "HEALTHY") agg.healthy++;
    else if (cat === "WARNING") agg.warning++;
    else if (cat === "SILENT_FAIL") agg.silentFail++;
    else if (cat === "NEVER_RUN") agg.neverRun++;
    else if (cat === "DISABLED") agg.disabled++;
    else if (cat === "STALE") agg.stale++;

    // Needs attention: anything that isn't healthy
    if (cat !== "HEALTHY") agg.needsAttention.push(w);
  }

  // Sort needs-attention by severity: silent-fail > stale > disabled > warning > never-run
  const severity: Record<WorkerCategory, number> = {
    SILENT_FAIL: 0,
    STALE: 1,
    DISABLED: 2,
    WARNING: 3,
    NEVER_RUN: 4,
    HEALTHY: 5,
  };
  agg.needsAttention.sort(
    (a, b) => severity[categorizeWorker(a)] - severity[categorizeWorker(b)],
  );

  return agg;
}

/**
 * Format a timestamp as relative time.
 */
export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "never";
  try {
    const ts = new Date(iso).getTime();
    if (Number.isNaN(ts)) return "—";
    const diffMs = Date.now() - ts;
    if (diffMs < 0) return "just now";
    const sec = Math.floor(diffMs / 1000);
    if (sec < 60) return `${sec}s ago`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const day = Math.floor(hr / 24);
    if (day < 30) return `${day}d ago`;
    return new Date(iso).toLocaleDateString();
  } catch {
    return "—";
  }
}

/**
 * POST /api/admin/workers/run — trigger a worker run.
 * Body: { worker_id, action: 'run' | 'pause' | 'reset' }
 */
export async function runWorker(
  workerId: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await clientFetch<{ ok?: boolean; error?: string }>(
      "/api/admin/workers/run",
      {
        method: "POST",
        body: { worker_id: workerId, action: "run" },
      },
    );
    return { ok: r?.ok !== false, error: r?.error };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * POST /api/admin/workers/pause — pause/resume a worker.
 * Body: { worker_id, action: 'pause' }
 */
export async function pauseWorker(
  workerId: string,
  mode: "pause" | "resume" = "pause",
): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await clientFetch<{ ok?: boolean; error?: string }>(
      "/api/admin/workers/pause",
      {
        method: "POST",
        body: { worker_id: workerId, action: "pause", mode },
      },
    );
    return { ok: r?.ok !== false, error: r?.error };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

/**
 * POST /api/admin/workers/reset — reset a worker to clean state.
 * Body: { worker_id, action: 'reset' }
 * Re-enables cron (if disabled) and clears consecutive_failures, error_message,
 * disabled_at/disabled_reason, last_stale_marked_at in worker_status.
 */
export async function resetWorker(
  workerId: string,
): Promise<{
  ok: boolean;
  error?: string;
  cronReenabled?: boolean;
  cronName?: string | null;
  cronId?: string | null;
  dbRowsUpdated?: number;
}> {
  try {
    const r = await clientFetch<{
      ok?: boolean;
      error?: string;
      cronReenabled?: boolean;
      cronName?: string | null;
      cronId?: string | null;
      dbRowsUpdated?: number;
    }>("/api/admin/workers/reset", {
      method: "POST",
      body: { worker_id: workerId, action: "reset" },
    });
    return {
      ok: r?.ok !== false,
      error: r?.error,
      cronReenabled: r?.cronReenabled,
      cronName: r?.cronName,
      cronId: r?.cronId,
      dbRowsUpdated: r?.dbRowsUpdated,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

// P0-12 Schedules
import type { SchedulesResponse } from "./types";

export async function getSchedules(): Promise<SchedulesResponse | null> {
  try {
    return await serverFetch<SchedulesResponse>("/api/admin/schedules");
  } catch (err) {
    console.error("[admin] getSchedules failed:", err);
    return null;
  }
}

import type {
  HealthSummaryResponse,
  HealthScoreResponse,
  CronLinuxResponse,
} from "./types";

export async function getHealthSummary(): Promise<HealthSummaryResponse | null> {
  try {
    return await serverFetch<HealthSummaryResponse>("/api/admin/health-summary");
  } catch (err) {
    console.error("[admin] getHealthSummary failed:", err);
    return null;
  }
}

export async function getHealthScore(): Promise<HealthScoreResponse | null> {
  try {
    return await serverFetch<HealthScoreResponse>("/api/admin/health-score");
  } catch (err) {
    console.error("[admin] getHealthScore failed:", err);
    return null;
  }
}

export async function getHealthScoreClient(): Promise<HealthScoreResponse | null> {
  try {
    return await clientFetch<HealthScoreResponse>("/api/admin/health-score");
  } catch (err) {
    console.error("[admin] getHealthScore (client) failed:", err);
    return null;
  }
}

export async function getCronLinux(): Promise<CronLinuxResponse | null> {
  try {
    return await serverFetch<CronLinuxResponse>("/api/admin/cron/linux");
  } catch (err) {
    console.error("[admin] getCronLinux failed:", err);
    return null;
  }
}

import type {
  NotificationPreferencesResponse,
  NotificationPreferences,
} from "./types";

export async function getNotificationPreferences(): Promise<NotificationPreferencesResponse | null> {
  try {
    return await serverFetch<NotificationPreferencesResponse>("/api/admin/notification/preferences");
  } catch (err) {
    console.error("[admin] getNotificationPreferences failed:", err);
    return null;
  }
}

export async function saveNotificationPreferences(
  preferences: Partial<NotificationPreferences>
): Promise<{ success: boolean } | null> {
  try {
    return await serverFetch<{ success: boolean }>("/api/admin/notification/preferences", {
      method: "POST",
      body: JSON.stringify({ preferences }),
    });
  } catch (err) {
    console.error("[admin] saveNotificationPreferences failed:", err);
    return null;
  }
}

// P0-13 Job History
import type { JobsResponse } from "./types";

export async function getJobs(limit = 200, task?: string, status?: string): Promise<JobsResponse | null> {
  try {
    const params = new URLSearchParams({ limit: String(limit) });
    if (task) params.set("task", task);
    if (status && status !== "all") params.set("status", status);
    return await serverFetch<JobsResponse>(`/api/admin/jobs?${params.toString()}`);
  } catch (err) {
    console.error("[admin] getJobs failed:", err);
    return null;
  }
}

// P0-14 Live Activity
import type { ActivityResponse } from "./types";

export async function getActivity(
  limit = 200,
  filters: { severity?: string; status?: string; event_type?: string; source?: string } = {}
): Promise<ActivityResponse | null> {
  try {
    const params = new URLSearchParams({ limit: String(limit) });
    if (filters.severity) params.set("severity", filters.severity);
    if (filters.status) params.set("status", filters.status);
    if (filters.event_type) params.set("event_type", filters.event_type);
    if (filters.source) params.set("source", filters.source);
    return await serverFetch<ActivityResponse>(`/api/admin/activity?${params.toString()}`);
  } catch (err) {
    console.error("[admin] getActivity failed:", err);
    return null;
  }
}

// P0-15 Reports
import type { ReportsResponse } from "./types";

export async function getReports(
  filters: {
    queue_status?: string;
    channel?: string;
    schedule_type?: string;
    client_id?: string;
    queue_limit?: number;
    log_limit?: number;
  } = {}
): Promise<ReportsResponse | null> {
  try {
    const params = new URLSearchParams();
    if (filters.queue_status) params.set("queue_status", filters.queue_status);
    if (filters.channel) params.set("channel", filters.channel);
    if (filters.schedule_type) params.set("schedule_type", filters.schedule_type);
    if (filters.client_id) params.set("client_id", filters.client_id);
    if (filters.queue_limit) params.set("queue_limit", String(filters.queue_limit));
    if (filters.log_limit) params.set("log_limit", String(filters.log_limit));
    const qs = params.toString();
    return await serverFetch<ReportsResponse>(`/api/admin/reports${qs ? `?${qs}` : ""}`);
  } catch (err) {
    console.error("[admin] getReports failed:", err);
    return null;
  }
}

export async function sendApprovedReports(): Promise<{ ok: boolean; sent?: number; failed?: number; failed_details?: { client_id: string; error: string }[]; error?: string } | null> {
  try {
    return await serverFetch<any>("/api/admin/reports/approval/send-all", { method: "POST", body: {} });
  } catch (err) {
    console.error("[admin] sendApprovedReports failed:", err);
    return null;
  }
}

export async function sendApprovedReport(id: number): Promise<{ ok: boolean; client_id?: string; error?: string } | null> {
  try {
    return await serverFetch<any>(`/api/admin/reports/approval/send/${id}`, { method: "POST", body: {} });
  } catch (err) {
    console.error("[admin] sendApprovedReport failed:", err);
    return null;
  }
}

export async function retryReportLog(id: number): Promise<{ ok: boolean; client_id?: string; error?: string } | null> {
  try {
    return await serverFetch<any>(`/api/admin/reports/logs/${id}/retry`, { method: "POST", body: {} });
  } catch (err) {
    console.error("[admin] retryReportLog failed:", err);
    return null;
  }
}

// P0-16 Playbooks
import type { PlaybooksResponse } from "./types";

export async function getPlaybooks(filters: {
  niche?: string;
  pattern_status?: string;
  limit?: number;
} = {}): Promise<PlaybooksResponse | null> {
  try {
    const params = new URLSearchParams();
    if (filters.niche) params.set("niche", filters.niche);
    if (filters.pattern_status) params.set("pattern_status", filters.pattern_status);
    if (filters.limit) params.set("limit", String(filters.limit));
    const qs = params.toString();
    return await serverFetch<PlaybooksResponse>(`/api/admin/playbooks${qs ? `?${qs}` : ""}`);
  } catch (err) {
    console.error("[admin] getPlaybooks failed:", err);
    return null;
  }
}

// P0-18 Strategy Brain
import type { StrategyResponse } from "./types";

export async function getStrategy(filters: {
  client_id?: string;
  event_type?: string;
  limit?: number;
} = {}): Promise<StrategyResponse | null> {
  try {
    const params = new URLSearchParams();
    if (filters.client_id) params.set("client_id", filters.client_id);
    if (filters.event_type) params.set("event_type", filters.event_type);
    if (filters.limit) params.set("limit", String(filters.limit));
    const qs = params.toString();
    return await serverFetch<StrategyResponse>(`/api/admin/strategy${qs ? `?${qs}` : ""}`);
  } catch (err) {
    console.error("[admin] getStrategy failed:", err);
    return null;
  }
}

// P0-19 Credentials
import type { CredentialsResponse } from "./types";

export async function getCredentials(filters: {
  client_id?: string;
  platform?: string;
  status?: "valid" | "invalid" | "";
  limit?: number;
} = {}): Promise<CredentialsResponse | null> {
  try {
    const params = new URLSearchParams();
    if (filters.client_id) params.set("client_id", filters.client_id);
    if (filters.platform) params.set("platform", filters.platform);
    if (filters.status) params.set("status", filters.status);
    if (filters.limit) params.set("limit", String(filters.limit));
    const qs = params.toString();
    return await serverFetch<CredentialsResponse>(`/api/admin/credentials/rich${qs ? `?${qs}` : ""}`);
  } catch (err) {
    console.error("[admin] getCredentials failed:", err);
    return null;
  }
}

// =================================================================
// P0-20 — Keyword Miner
// =================================================================
import type {
  KeywordIntelligenceResponse,
  SeoKeywordsResponse,
  ZeroCpcKeywordsResponse,
  BulkKeywordAction,
  BulkKeywordActionRequest,
  BulkKeywordActionResponse,
  BulkKeywordSource,
} from "./types";

export async function getKeywordIntelligence(filters: {
  client_id?: string;
  category?: string;
  source?: string;
  priority?: string;
  status?: string;
  approval_status?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<KeywordIntelligenceResponse | null> {
  try {
    const params = new URLSearchParams();
    if (filters.client_id) params.set("client_id", filters.client_id);
    if (filters.category) params.set("category", filters.category);
    if (filters.source) params.set("source", filters.source);
    if (filters.priority) params.set("priority", filters.priority);
    if (filters.status) params.set("status", filters.status);
    if (filters.approval_status) params.set("approval_status", filters.approval_status);
    if (filters.limit) params.set("limit", String(filters.limit));
    if (filters.offset) params.set("offset", String(filters.offset));
    const qs = params.toString();
    return await serverFetch<KeywordIntelligenceResponse>(
      `/api/admin/keywords/intelligence${qs ? `?${qs}` : ""}`
    );
  } catch (err) {
    console.error("[admin] getKeywordIntelligence failed:", err);
    return null;
  }
}

export async function getSeoKeywords(filters: {
  client_id?: string;
  status?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<SeoKeywordsResponse | null> {
  try {
    const params = new URLSearchParams();
    if (filters.client_id) params.set("client_id", filters.client_id);
    if (filters.status) params.set("status", filters.status);
    if (filters.limit) params.set("limit", String(filters.limit));
    if (filters.offset) params.set("offset", String(filters.offset));
    const qs = params.toString();
    return await serverFetch<SeoKeywordsResponse>(
      `/api/admin/keywords/seo${qs ? `?${qs}` : ""}`
    );
  } catch (err) {
    console.error("[admin] getSeoKeywords failed:", err);
    return null;
  }
}

export async function getZeroCpcKeywords(filters: {
  client_id?: string;
  status?: string;
  competition_level?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<ZeroCpcKeywordsResponse | null> {
  try {
    const params = new URLSearchParams();
    if (filters.client_id) params.set("client_id", filters.client_id);
    if (filters.status) params.set("status", filters.status);
    if (filters.competition_level) params.set("competition_level", filters.competition_level);
    if (filters.limit) params.set("limit", String(filters.limit));
    if (filters.offset) params.set("offset", String(filters.offset));
    const qs = params.toString();
    return await serverFetch<ZeroCpcKeywordsResponse>(
      `/api/admin/keywords/zero-cpc${qs ? `?${qs}` : ""}`
    );
  } catch (err) {
    console.error("[admin] getZeroCpcKeywords failed:", err);
    return null;
  }
}

export async function triggerKeywordMiner(
  task: string
): Promise<{ message: string; output: string } | null> {
  try {
    return await serverFetch<{ message: string; output: string }>(
      "/api/actions/run-task",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task }),
      }
    );
  } catch (err) {
    console.error("[admin] triggerKeywordMiner failed:", err);
    return null;
  }
}

/**
 * POST /api/admin/keywords/bulk-action — Boss workflow end-to-end.
 * Used for: approve / reject / push_to_strategy / mark_seo / apply_zero_cpc / push_to_seo / mark_indexed.
 */
export async function bulkKeywordAction(
  ids: Array<number | string>,
  action: BulkKeywordAction,
  source: BulkKeywordSource = "intelligence"
): Promise<BulkKeywordActionResponse> {
  try {
    return await clientFetch<BulkKeywordActionResponse>(
      "/api/admin/keywords/bulk-action",
      {
        method: "POST",
        body: { ids, action, source },
      }
    );
  } catch (err) {
    return {
      success: false,
      source,
      action,
      affected: 0,
      total: 0,
      details: {},
      error: err instanceof Error ? err.message : "unknown",
      timestamp: new Date().toISOString(),
    };
  }
}

export async function getWorkerStatus(): Promise<{ workers: Array<{
  workerName: string;
  status: string;
  lastRun: string | null;
  lastSuccess: string | null;
  consecutiveFailures: number;
  errorMessage: string | null;
}> } | null> {
  try {
    return await serverFetch<{ workers: Array<{
      workerName: string;
      status: string;
      lastRun: string | null;
      lastSuccess: string | null;
      consecutiveFailures: number;
      errorMessage: string | null;
    }> }>("/api/admin/workers/status");
  } catch (err) {
    console.error("[admin] getWorkerStatus failed:", err);
    return null;
  }
}

// ============================================================================
// P0-21 — Invoicing API helpers
// ============================================================================

export interface InvoiceFilters {
  client_id?: string;
  status?: InvoiceStatus;
  overdue_only?: boolean;
  limit?: number;
  offset?: number;
}

/** SSR fetch: list invoices with optional filters. */
export async function getInvoices(
  filters: InvoiceFilters = {}
): Promise<InvoiceListResponse | null> {
  try {
    const params = new URLSearchParams();
    if (filters.client_id) params.set("client_id", filters.client_id);
    if (filters.status) params.set("status", filters.status);
    if (filters.overdue_only) params.set("overdue_only", "1");
    if (typeof filters.limit === "number") params.set("limit", String(filters.limit));
    if (typeof filters.offset === "number") params.set("offset", String(filters.offset));
    const qs = params.toString();
    return await serverFetch<InvoiceListResponse>(
      `/api/admin/invoicing${qs ? `?${qs}` : ""}`
    );
  } catch (err) {
    console.error("[admin] getInvoices failed:", err);
    return null;
  }
}

/** SSR fetch: single invoice by id. */
export async function getInvoice(id: string): Promise<Invoice | null> {
  try {
    const res = await serverFetch<InvoiceSingleResponse>(`/api/admin/invoicing/${encodeURIComponent(id)}`);
    return res?.invoice || null;
  } catch (err) {
    console.error("[admin] getInvoice failed:", err);
    return null;
  }
}

/** Browser mutation: create new invoice. */
export async function createInvoice(
  payload: InvoiceCreatePayload
): Promise<Invoice | null> {
  try {
    const res = await clientFetch<InvoiceSingleResponse>("/api/admin/invoicing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res?.invoice || null;
  } catch (err) {
    console.error("[admin] createInvoice failed:", err);
    return null;
  }
}

/** Browser mutation: partial update. */
export async function updateInvoice(
  id: string,
  payload: InvoiceUpdatePayload
): Promise<Invoice | null> {
  try {
    const res = await clientFetch<InvoiceSingleResponse>(`/api/admin/invoicing/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res?.invoice || null;
  } catch (err) {
    console.error("[admin] updateInvoice failed:", err);
    return null;
  }
}

/** Browser mutation: mark an invoice as paid. */
export async function markInvoicePaid(
  id: string,
  payload: InvoiceMarkPaidPayload = {}
): Promise<Invoice | null> {
  try {
    const res = await clientFetch<InvoiceSingleResponse>(
      `/api/admin/invoicing/${encodeURIComponent(id)}/mark-paid`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
    return res?.invoice || null;
  } catch (err) {
    console.error("[admin] markInvoicePaid failed:", err);
    return null;
  }
}

/** Browser mutation: cancel an unpaid invoice (soft cancel). */
export async function cancelInvoice(id: string): Promise<Invoice | null> {
  try {
    const res = await clientFetch<InvoiceSingleResponse>(
      `/api/admin/invoicing/${encodeURIComponent(id)}/cancel`,
      { method: "POST" }
    );
    return res?.invoice || null;
  } catch (err) {
    console.error("[admin] cancelInvoice failed:", err);
    return null;
  }
}

// =============================================================
// P0-22 — Teams API helpers
// =============================================================

export interface TeamFilters {
  status?: TeamStatus;
  limit?: number;
  offset?: number;
}

/** SSR fetch: list teams with member/client counts and summary. */
export async function getTeams(
  filters: TeamFilters = {}
): Promise<TeamListResponse | null> {
  try {
    const params = new URLSearchParams();
    if (filters.status) params.set("status", filters.status);
    if (typeof filters.limit === "number") params.set("limit", String(filters.limit));
    if (typeof filters.offset === "number") params.set("offset", String(filters.offset));
    const qs = params.toString();
    return await serverFetch<TeamListResponse>(`/api/admin/teams${qs ? `?${qs}` : ""}`);
  } catch (err) {
    console.error("[admin] getTeams failed:", err);
    return null;
  }
}

/** SSR fetch: single team detail (members + assignments). */
export async function getTeamDetail(id: string): Promise<TeamDetailResponse | null> {
  try {
    return await serverFetch<TeamDetailResponse>(`/api/admin/teams/${encodeURIComponent(id)}`);
  } catch (err) {
    console.error("[admin] getTeamDetail failed:", err);
    return null;
  }
}

/** Browser mutation: create new team. */
export async function createTeam(payload: TeamCreatePayload): Promise<TeamDetailResponse | null> {
  try {
    return await clientFetch<TeamDetailResponse>("/api/admin/teams", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error("[admin] createTeam failed:", err);
    return null;
  }
}

/** Browser mutation: partial team update. */
export async function updateTeam(
  id: string,
  payload: TeamUpdatePayload
): Promise<TeamDetailResponse | null> {
  try {
    return await clientFetch<TeamDetailResponse>(
      `/api/admin/teams/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
  } catch (err) {
    console.error("[admin] updateTeam failed:", err);
    return null;
  }
}

/** Browser mutation: add a member to a team. */
export async function addTeamMember(
  teamId: string,
  payload: TeamMemberAddPayload
): Promise<TeamDetailResponse | null> {
  try {
    return await clientFetch<TeamDetailResponse>(
      `/api/admin/teams/${encodeURIComponent(teamId)}/members`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
  } catch (err) {
    console.error("[admin] addTeamMember failed:", err);
    return null;
  }
}

/** Browser mutation: remove a member from a team. */
export async function removeTeamMember(
  teamId: string,
  memberId: string
): Promise<TeamDetailResponse | null> {
  try {
    return await clientFetch<TeamDetailResponse>(
      `/api/admin/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(memberId)}`,
      { method: "DELETE" }
    );
  } catch (err) {
    console.error("[admin] removeTeamMember failed:", err);
    return null;
  }
}

/** Browser mutation: assign a client to a team (idempotent). */
export async function assignClientToTeam(
  teamId: string,
  payload: TeamClientAssignPayload
): Promise<TeamDetailResponse | null> {
  try {
    return await clientFetch<TeamDetailResponse>(
      `/api/admin/teams/${encodeURIComponent(teamId)}/clients`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    );
  } catch (err) {
    console.error("[admin] assignClientToTeam failed:", err);
    return null;
  }
}

/** Browser mutation: unassign a client from a team. */
export async function unassignClientFromTeam(
  teamId: string,
  clientId: string
): Promise<TeamDetailResponse | null> {
  try {
    return await clientFetch<TeamDetailResponse>(
      `/api/admin/teams/${encodeURIComponent(teamId)}/clients/${encodeURIComponent(clientId)}`,
      { method: "DELETE" }
    );
  } catch (err) {
    console.error("[admin] unassignClientFromTeam failed:", err);
    return null;
  }
}

// ─── P0-23 Tags API helpers ──────────────────────────────────────────

export interface TagFilters {
  category?: TagCategory;
  target_type?: TagTargetType;
  limit?: number;
  offset?: number;
}

/** SSR fetch: list tags with usage_count + breakdown by target_type. */
export async function getTags(filters: TagFilters = {}): Promise<TagListResponse | null> {
  try {
    const params: Record<string, string> = {};
    if (filters.category) params.category = filters.category;
    if (filters.target_type) params.target_type = filters.target_type;
    if (filters.limit) params.limit = String(filters.limit);
    if (filters.offset) params.offset = String(filters.offset);
    const qs = new URLSearchParams(params).toString();
    return await serverFetch<TagListResponse>(`/api/admin/tags${qs ? `?${qs}` : ""}`);
  } catch (err) {
    console.error("[admin] getTags failed:", err);
    return null;
  }
}

/** SSR fetch: single tag detail with assignments. */
export async function getTagDetail(
  id: string,
  opts: { limit?: number; offset?: number; target_type?: TagTargetType } = {}
): Promise<TagDetailResponse | null> {
  try {
    const params: Record<string, string> = {};
    if (opts.limit) params.limit = String(opts.limit);
    if (opts.offset) params.offset = String(opts.offset);
    if (opts.target_type) params.target_type = opts.target_type;
    const qs = new URLSearchParams(params).toString();
    return await serverFetch<TagDetailResponse>(`/api/admin/tags/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`);
  } catch (err) {
    console.error("[admin] getTagDetail failed:", err);
    return null;
  }
}

/** SSR fetch: list tags for a specific target (e.g., all tags on a client). */
export async function getTagsForTarget(
  targetType: TagTargetType,
  targetId: string
): Promise<TagTargetResponse | null> {
  try {
    return await serverFetch<TagTargetResponse>(
      `/api/admin/tags/targets/${encodeURIComponent(targetType)}/${encodeURIComponent(targetId)}`
    );
  } catch (err) {
    console.error("[admin] getTagsForTarget failed:", err);
    return null;
  }
}

/** Browser mutation: create tag. */
export async function createTag(
  payload: TagCreatePayload
): Promise<{ ok: boolean; tag?: Tag & { breakdown: Record<string, number>; assignments: TagAssignmentList }; error?: string; message?: string } | null> {
  try {
    return await clientFetch("/api/admin/tags", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error("[admin] createTag failed:", err);
    return null;
  }
}

/** Browser mutation: partial update tag. */
export async function updateTag(
  id: string,
  payload: TagUpdatePayload
): Promise<{ ok: boolean; tag?: Tag & { breakdown: Record<string, number>; assignments: TagAssignmentList }; error?: string; message?: string } | null> {
  try {
    return await clientFetch(
      `/api/admin/tags/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(payload) }
    );
  } catch (err) {
    console.error("[admin] updateTag failed:", err);
    return null;
  }
}

/** Browser mutation: hard delete tag (cascades assignments). */
export async function deleteTag(id: string): Promise<{ ok: boolean; deleted?: { id: string; name: string; assignments_removed: number }; error?: string } | null> {
  try {
    return await clientFetch(`/api/admin/tags/${encodeURIComponent(id)}`, { method: "DELETE" });
  } catch (err) {
    console.error("[admin] deleteTag failed:", err);
    return null;
  }
}

/** Browser mutation: assign tag to target. Idempotent. */
export async function assignTag(
  tagId: string,
  payload: TagAssignPayload
): Promise<{ ok: true; assignment: { id: string; tag_id: string; target_type: TagTargetType; target_id: string; target_label: string | null; assigned_by: string | null; assigned_at: string }; idempotent: boolean } | null> {
  try {
    return await clientFetch(
      `/api/admin/tags/${encodeURIComponent(tagId)}/assign`,
      { method: "POST", body: JSON.stringify(payload) }
    );
  } catch (err) {
    console.error("[admin] assignTag failed:", err);
    return null;
  }
}

/** Browser mutation: remove assignment by id. */
export async function unassignTag(
  tagId: string,
  assignmentId: string
): Promise<{ ok: boolean; removed?: { id: string; tag_id: string; target_type: TagTargetType; target_id: string }; error?: string } | null> {
  try {
    return await clientFetch(
      `/api/admin/tags/${encodeURIComponent(tagId)}/assign/${encodeURIComponent(assignmentId)}`,
      { method: "DELETE" }
    );
  } catch (err) {
    console.error("[admin] unassignTag failed:", err);
    return null;
  }
}

// ── AI Learning & Research (P0-7) ─────────────────────────────────────────────

/**
 * GET /api/admin/ai-learning/status — list recent learning jobs + aggregate stats.
 * Optional ?clientId= filter.
 */
export async function getAILearningStatus(
  clientId?: string
): Promise<AILearningStatusResponse | null> {
  try {
    const q = clientId ? `?clientId=${encodeURIComponent(clientId)}` : "";
    return await serverFetch<AILearningStatusResponse>(
      `/api/admin/ai-learning/status${q}`
    );
  } catch (err) {
    console.error("[admin] getAILearningStatus failed:", err);
    return null;
  }
}

/**
 * GET /api/admin/ai-learning/status — with extended filters (status, clientId, limit).
 * Used by AI Learning page Job Queue / Completed / Failed tabs.
 */
export async function getAILearningJobs(filters?: {
  clientId?: string;
  status?: string;
  limit?: number;
}): Promise<AILearningStatusResponse | null> {
  try {
    const params = new URLSearchParams();
    if (filters?.clientId) params.set("clientId", filters.clientId);
    if (filters?.status) params.set("status", filters.status);
    if (filters?.limit) params.set("limit", String(filters.limit));
    const q = params.toString() ? `?${params.toString()}` : "";
    return await serverFetch<AILearningStatusResponse>(
      `/api/admin/ai-learning/status${q}`
    );
  } catch (err) {
    console.error("[admin] getAILearningJobs failed:", err);
    return null;
  }
}

/**
 * POST /api/admin/learning/trigger/:clientId — manually trigger AI learning for a client.
 */
export async function triggerAILearning(clientId: string): Promise<unknown> {
  return apiPost(
    `/api/admin/learning/trigger/${encodeURIComponent(clientId)}`,
    {}
  );
}

/**
 * GET /api/admin/ai-research — list all research jobs + stats.
 */
export async function getAIResearch(
  clientId?: string
): Promise<AIResearchResponse | null> {
  try {
    if (clientId) {
      return await serverFetch<AIResearchResponse>(
        `/api/admin/ai-research/${encodeURIComponent(clientId)}`
      );
    }
    return await serverFetch<AIResearchResponse>("/api/admin/ai-research");
  } catch (err) {
    console.error("[admin] getAIResearch failed:", err);
    return null;
  }
}

// ── LLM Brain (P0-6) ──────────────────────────────────────────────────────────

import type { LLMUsageResponse } from "./llm-types";
import type {
  WinningCampaignsResponse,
  WinningPatternsResponse,
  PerformanceBucket,
} from "./winning-types";

/**
 * GET /api/admin/llm/usage?range=7d&source=strategy
 * Returns aggregate stats, by-model, by-source, by-day, and recent 30 calls.
 */
export async function getLLMUsage(
  range: "24h" | "7d" | "30d" = "7d",
  source?: string
): Promise<LLMUsageResponse | null> {
  try {
    const params = new URLSearchParams({ range });
    if (source) params.set("source", source);
    return await serverFetch<LLMUsageResponse>(
      `/api/admin/llm/usage?${params.toString()}`
    );
  } catch (err) {
    console.error("[admin] getLLMUsage failed:", err);
    return null;
  }
}

// ── Winning Campaign Finder (P0-1) ────────────────────────────────────────────

/**
 * GET /api/admin/winning-campaigns
 * Returns aggregate stats, top winning/mixed campaigns, recent recommendations,
 * and per-action-type breakdown. Joins campaign_dna + winning_strategy_recommendations.
 */
export async function getWinningCampaigns(
  clientId?: string,
  bucket: PerformanceBucket | "all" = "all",
  limit = 20
): Promise<WinningCampaignsResponse | null> {
  try {
    const params = new URLSearchParams();
    if (clientId) params.set("clientId", clientId);
    if (bucket && bucket !== "all") params.set("bucket", bucket);
    if (limit) params.set("limit", String(Math.min(limit, 200)));
    const qs = params.toString();
    return await serverFetch<WinningCampaignsResponse>(
      `/api/admin/winning-campaigns${qs ? `?${qs}` : ""}`
    );
  } catch (err) {
    console.error("[admin] getWinningCampaigns failed:", err);
    return null;
  }
}

/**
 * GET /api/admin/winning-patterns?industry=&success_rate_min=0.67&evidence_min=3
 * Returns google_ads_patterns rows with status='winning' filtered by quality gates.
 * Used by the "Winning Patterns Library" tab so Boss can reuse proven patterns.
 */
export async function getWinningPatterns(
  industry?: string,
  successRateMin = 0.67,
  evidenceMin = 3,
  limit = 50,
): Promise<WinningPatternsResponse | null> {
  try {
    const params = new URLSearchParams();
    if (industry) params.set("industry", industry);
    if (successRateMin !== undefined) params.set("success_rate_min", String(successRateMin));
    if (evidenceMin !== undefined) params.set("evidence_min", String(evidenceMin));
    if (limit) params.set("limit", String(Math.min(limit, 200)));
    const qs = params.toString();
    return await serverFetch<WinningPatternsResponse>(
      `/api/admin/winning-patterns${qs ? `?${qs}` : ""}`,
    );
  } catch (err) {
    console.error("[admin] getWinningPatterns failed:", err);
    return null;
  }
}

/**
 * POST /api/admin/queues/bulk — bulk approve/reject queue items.
 * Convenience helper used by the Recommendations Inbox tab.
 */
export async function bulkApproveQueueItems(
  ids: Array<number | string>,
  note = "approved via winning-campaigns inbox",
): Promise<{ ok: boolean; count?: number; error?: string }> {
  return bulkQueueAction("approve", ids, note);
}

export async function bulkRejectQueueItems(
  ids: Array<number | string>,
  reason = "rejected via winning-campaigns inbox",
): Promise<{ ok: boolean; count?: number; error?: string }> {
  return bulkQueueAction("reject", ids, reason);
}

// ============================================================================
// OpenClaw Brain — chat, memory, insights, LLM health
// ============================================================================

export async function getBrainStatus(): Promise<BrainStatusResponse | null> {
  try {
    return await serverFetch<BrainStatusResponse>("/api/admin/brain-status");
  } catch (err) {
    console.error("[admin] getBrainStatus failed:", err);
    return null;
  }
}

export async function getBrainInsights(
  clientId?: string,
  limit = 20,
): Promise<BrainInsightsResponse | null> {
  try {
    const params = new URLSearchParams();
    if (clientId) params.set("client_id", clientId);
    if (limit) params.set("limit", String(limit));
    const qs = params.toString();
    return await serverFetch<BrainInsightsResponse>(
      `/api/admin/insights${qs ? `?${qs}` : ""}`,
    );
  } catch (err) {
    console.error("[admin] getBrainInsights failed:", err);
    return null;
  }
}

export async function getBrainMemory(
  tier?: string,
): Promise<BrainMemoryResponse | null> {
  try {
    const params = new URLSearchParams();
    if (tier) params.set("tier", tier);
    const qs = params.toString();
    // Backend returns { history: [{ timestamp, type, data, source, id }] }
    const raw = await serverFetch<{
      history?: Array<{
        timestamp?: string;
        type?: string;
        data?: { message?: string; summary?: string };
        source?: string;
        id?: string;
      }>;
      total?: number;
    }>(`/api/admin/brain/memory${qs ? `?${qs}` : ""}`);
    const entries = (raw?.history ?? []).map((h) => ({
      tier: "hot",
      title: h.data?.summary ?? h.data?.message?.slice(0, 80) ?? h.type ?? "memory",
      content: h.data?.message ?? h.data?.summary ?? "",
      client_id: null,
      updated_at: h.timestamp,
      source: h.source,
      id: h.id,
    }));
    return {
      entries,
      total: raw?.total ?? entries.length,
    };
  } catch (err) {
    console.error("[admin] getBrainMemory failed:", err);
    return null;
  }
}

export async function askBrain(
  question: string,
  clientId?: string,
): Promise<AskBrainResponse | null> {
  try {
    return await serverFetch<AskBrainResponse>("/api/admin/ask-brain", {
      method: "POST",
      body: { question, client_id: clientId },
    });
  } catch (err) {
    console.error("[admin] askBrain failed:", err);
    return null;
  }
}

export async function getLLMBrainHealth(): Promise<LLMBrainHealthResponse | null> {
  try {
    return await serverFetch<LLMBrainHealthResponse>("/api/admin/llm-brain/health");
  } catch (err) {
    console.error("[admin] getLLMBrainHealth failed:", err);
    return null;
  }
}


export async function getIntegrations(): Promise<IntegrationsResponse | null> {
  try {
    const data = await serverFetch<{
      credentials?: Array<{
        id?: string | number;
        client_id?: string;
        client_name?: string;
        service?: string;
        status?: string;
        is_valid?: number;
        last_checked_at?: string;
        expires_at?: string;
        error?: string | null;
        email?: string | null;
        scope?: string | null;
      }>;
      total?: number;
      connected?: number;
      expiring?: number;
      expired?: number;
    }>(`/api/admin/credentials/rich`);
    const credentials: Array<{
      id: string;
      client_id?: string;
      client_name?: string;
      service?: string;
      status?: string;
      is_valid?: 0 | 1;
      last_checked_at?: string;
      expires_at?: string | null;
      error?: string | null;
      email?: string | null;
      scope?: string | null;
    }> = (data?.credentials ?? []).map((c) => ({
      id: String(c.id ?? ""),
      client_id: c.client_id,
      client_name: c.client_name,
      service: c.service,
      status: c.status ?? (c.is_valid === 1 ? "connected" : "error"),
      is_valid: (c.is_valid === 1 ? 1 : 0) as 0 | 1,
      last_checked_at: c.last_checked_at,
      expires_at: c.expires_at,
      error: c.error,
      email: c.email,
      scope: c.scope,
    }));
    return {
      credentials,
      total: data?.total ?? credentials.length,
      connected: data?.connected ?? credentials.filter((c) => c.is_valid === 1).length,
      expiring: data?.expiring ?? 0,
      expired: data?.expired ?? credentials.filter((c) => c.is_valid === 0).length,
    };
  } catch (err) {
    console.error("[admin] getIntegrations failed:", err);
    return null;
  }
}

// ============================================================================
// Meta Ads (Division 2)
// ============================================================================

export async function getMetaAdsSummary(
  clientId?: string,
): Promise<MetaAdsResponse | null> {
  try {
    if (!clientId) {
      return { campaigns: [], totalSpend: 0, totalConversions: 0 };
    }
    const data = await serverFetch<{
      ads_metrics_30d?: Array<{
        campaign_id?: string;
        campaign_name?: string;
        spend?: number;
        conversions?: number;
        impressions?: number;
        clicks?: number;
        cpa?: number;
        roas?: number;
      }>;
    }>(`/api/admin/analytics/${clientId}`);
    const campaigns = (data?.ads_metrics_30d ?? []).map((m, i) => ({
      id: m.campaign_id ?? String(i),
      name: m.campaign_name ?? "—",
      spend: Number(m.spend ?? 0),
      conversions: Number(m.conversions ?? 0),
      impressions: Number(m.impressions ?? 0),
      clicks: Number(m.clicks ?? 0),
      cpa: Number(m.cpa ?? 0),
      roas: Number(m.roas ?? 0),
    }));
    return {
      campaigns,
      totalSpend: campaigns.reduce((s, c) => s + (c.spend ?? 0), 0),
      totalConversions: campaigns.reduce((s, c) => s + (c.conversions ?? 0), 0),
    };
  } catch (err) {
    console.error("[admin] getMetaAdsSummary failed:", err);
    return null;
  }
}

export async function getChannelMetaAdsSummary(): Promise<MetaAdsSummaryResponse | null> {
  try {
    return await serverFetch<MetaAdsSummaryResponse>(
      "/api/admin/channels/meta-ads/summary",
    );
  } catch (err) {
    console.error("[admin] getChannelMetaAdsSummary failed:", err);
    return null;
  }
}

// ============================================================================
// Channels Division Summary (Google Ads / SEO / WhatsApp / Email)
// ============================================================================

export async function getChannelGoogleAdsSummary(): Promise<ChannelGoogleAdsSummaryResponse | null> {
  try {
    return await serverFetch<ChannelGoogleAdsSummaryResponse>(
      "/api/admin/channels/google-ads/summary",
    );
  } catch (err) {
    console.error("[admin] getChannelGoogleAdsSummary failed:", err);
    return null;
  }
}

export async function getChannelSeoSummary(): Promise<ChannelSeoSummaryResponse | null> {
  try {
    return await serverFetch<ChannelSeoSummaryResponse>(
      "/api/admin/channels/seo/summary",
    );
  } catch (err) {
    console.error("[admin] getChannelSeoSummary failed:", err);
    return null;
  }
}

export async function getChannelWhatsappSummary(): Promise<ChannelWhatsappSummaryResponse | null> {
  try {
    return await serverFetch<ChannelWhatsappSummaryResponse>(
      "/api/admin/channels/whatsapp/summary",
    );
  } catch (err) {
    console.error("[admin] getChannelWhatsappSummary failed:", err);
    return null;
  }
}

export async function getChannelEmailSummary(): Promise<ChannelEmailSummaryResponse | null> {
  try {
    return await serverFetch<ChannelEmailSummaryResponse>(
      "/api/admin/channels/email/summary",
    );
  } catch (err) {
    console.error("[admin] getChannelEmailSummary failed:", err);
    return null;
  }
}

// ============================================================================
// Outbound Pipeline (Division 4)
// ============================================================================

export async function getOutboundDashboard(): Promise<OutboundDashboardResponse | null> {
  try {
    const data = await serverFetch<any>("/api/admin/outbound/dashboard");
    if (!data) return null;
    const analytics = data.analytics || {};
    return {
      totalProspects: data.prospects?.total,
      hot: data.prospects?.hot,
      warm: data.prospects?.warm,
      cold: data.prospects?.cold,
      emailsSent7d: analytics.emails_sent,
      openRate: analytics.emails_opened && analytics.emails_sent ? analytics.emails_opened / analytics.emails_sent : undefined,
      replyRate: analytics.emails_replied && analytics.emails_sent ? analytics.emails_replied / analytics.emails_sent : undefined,
      lastScrape: analytics.date,
    };
  } catch (err) {
    console.error("[admin] getOutboundDashboard failed:", err);
    return null;
  }
}

export async function getOutboundProspects(
  limit = 50,
  status?: string,
): Promise<OutboundProspectsResponse | null> {
  try {
    const params = new URLSearchParams();
    if (limit) params.set("limit", String(limit));
    if (status) params.set("status", status);
    const qs = params.toString();
    const data = await serverFetch<any>(
      `/api/admin/outbound/prospects${qs ? `?${qs}` : ""}`,
    );
    if (!data || !Array.isArray(data.rows)) return null;
    return {
      ok: data.ok,
      rows: data.rows,
      total: data.total,
      hot: data.hot,
      warm: data.warm,
      cold: data.cold,
    };
  } catch (err) {
    console.error("[admin] getOutboundProspects failed:", err);
    return null;
  }
}

export async function getOutboundCampaigns(): Promise<OutboundCampaignsResponse | null> {
  try {
    const data = await serverFetch<any>("/api/admin/outbound/campaigns");
    if (!data || !Array.isArray(data.campaigns)) return null;
    return { campaigns: data.campaigns, total: data.total };
  } catch (err) {
    console.error("[admin] getOutboundCampaigns failed:", err);
    return null;
  }
}

export async function getOutboundEmails(
  limit = 50,
): Promise<OutboundEmailsResponse | null> {
  try {
    const data = await serverFetch<any>(
      `/api/admin/outbound/emails?limit=${limit}`,
    );
    if (!data || !Array.isArray(data.emails)) return null;
    return { emails: data.emails, total: data.total };
  } catch (err) {
    console.error("[admin] getOutboundEmails failed:", err);
    return null;
  }
}

export async function getOutboundDnc(
  limit = 50,
): Promise<OutboundDncResponse | null> {
  try {
    const data = await serverFetch<any>(
      `/api/admin/outbound/dnc?limit=${limit}`,
    );
    if (!data || !Array.isArray(data.rows)) return null;
    const entries = data.rows.map((r: any) => ({
      id: r.id,
      email: r.contact_key ?? "",
      reason: r.reason,
      source: r.source,
      blocked_at: r.created_at,
    }));
    return { entries, total: data.total ?? entries.length };
  } catch (err) {
    console.error("[admin] getOutboundDnc failed:", err);
    return null;
  }
}

export async function getOutboundTemplates(): Promise<{ templates?: any[] } | null> {
  try {
    const data = await serverFetch<any>("/api/admin/outbound/templates");
    if (!data || !Array.isArray(data.rows)) return null;
    const templates = data.rows.map((r: any) => ({
      id: r.id,
      name: r.template_name ?? "",
      subject: r.subject_template ?? "",
      body_preview: "",
      variables: [],
      is_active: true,
      created_at: "",
      updated_at: "",
    }));
    return { templates };
  } catch (err) {
    console.error("[admin] getOutboundTemplates failed:", err);
    return null;
  }
}

export async function getOutboundSmtpProfiles(): Promise<{ profiles?: any[] } | null> {
  try {
    return await serverFetch<{ profiles?: any[] }>(
      "/api/admin/outbound/smtp-profiles",
    );
  } catch (err) {
    console.error("[admin] getOutboundSmtpProfiles failed:", err);
    return null;
  }
}

export async function triggerOutboundPipeline(step?: string): Promise<{ ok: boolean; message?: string } | null> {
  try {
    return await serverFetch<{ ok: boolean; message?: string }>(
      "/api/admin/outbound/pipeline/run",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: step || "orchestrator", dryRun: false }),
      }
    );
  } catch (err) {
    console.error("[admin] triggerOutboundPipeline failed:", err);
    return null;
  }
}

// ============================================================================
// Phase 4 — New Pages for Uncovered Divisions
// ============================================================================

export async function getBriefing(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/briefing");
  } catch (err) {
    console.error("[admin] getBriefing failed:", err);
    return null;
  }
}

export async function getBriefingHistory(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/briefing/history");
  } catch (err) {
    console.error("[admin] getBriefingHistory failed:", err);
    return null;
  }
}

export async function getCompetitors(clientId: string): Promise<any | null> {
  try {
    return await serverFetch<any>(`/api/admin/competitors/${clientId}`);
  } catch (err) {
    console.error("[admin] getCompetitors failed:", err);
    return null;
  }
}

/**
 * GET /api/admin/competitors/:clientId — typed wrapper returning CompetitorRow[].
 * Used by Competitors page (By Client tab).
 */
export async function getCompetitorIntelligence(
  clientId: string
): Promise<CompetitorIntelligenceResponse | null> {
  try {
    return await serverFetch<CompetitorIntelligenceResponse>(
      `/api/admin/competitors/${encodeURIComponent(clientId)}`
    );
  } catch (err) {
    console.error("[admin] getCompetitorIntelligence failed:", err);
    return null;
  }
}

export async function getMarketResearch(clientId: string): Promise<any | null> {
  try {
    return await serverFetch<any>(`/api/admin/market-research/${clientId}`);
  } catch (err) {
    console.error("[admin] getMarketResearch failed:", err);
    return null;
  }
}

export async function getMarketResults(clientId: string): Promise<any | null> {
  try {
    return await serverFetch<any>(`/api/admin/market/results/${clientId}`);
  } catch (err) {
    console.error("[admin] getMarketResults failed:", err);
    return null;
  }
}

export async function getLpAuditSummary(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/lp-audit/summary");
  } catch (err) {
    console.error("[admin] getLpAuditSummary failed:", err);
    return null;
  }
}

export async function getLpAuditPages(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/lp-audit/pages");
  } catch (err) {
    console.error("[admin] getLpAuditPages failed:", err);
    return null;
  }
}

export async function getLpAuditPipeline(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/lp-audit/pipeline");
  } catch (err) {
    console.error("[admin] getLpAuditPipeline failed:", err);
    return null;
  }
}

export async function getClientFeedback(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/client-feedback");
  } catch (err) {
    console.error("[admin] getClientFeedback failed:", err);
    return null;
  }
}

export async function getChatHistory(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/chat-terminal/history");
  } catch (err) {
    console.error("[admin] getChatHistory failed:", err);
    return null;
  }
}

export async function getRagStatus(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/rag/status");
  } catch (err) {
    console.error("[admin] getRagStatus failed:", err);
    return null;
  }
}

export async function getClientDriveLinks(clientId: string): Promise<any | null> {
  try {
    return await serverFetch<any>(`/api/admin/clients/${clientId}/drive-links`);
  } catch (err) {
    console.error("[admin] getClientDriveLinks failed:", err);
    return null;
  }
}

export async function getClientFolders(clientId: string): Promise<any | null> {
  try {
    return await serverFetch<any>(`/api/admin/clients/${clientId}/folders`);
  } catch (err) {
    console.error("[admin] getClientFolders failed:", err);
    return null;
  }
}

export async function getAlertCountByLevel(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/notifications/count-by-level");
  } catch (err) {
    console.error("[admin] getAlertCountByLevel failed:", err);
    return null;
  }
}

export async function getAlertTypes(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/notifications/alert-types");
  } catch (err) {
    console.error("[admin] getAlertTypes failed:", err);
    return null;
  }
}

export async function getNotificationStats(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/notifications/stats");
  } catch (err) {
    console.error("[admin] getNotificationStats failed:", err);
    return null;
  }
}

export async function getNotificationBySource(): Promise<any | null> {
  try {
    return await serverFetch<any>("/api/admin/notifications/by-source");
  } catch (err) {
    console.error("[admin] getNotificationBySource failed:", err);
    return null;
  }
}

// ============================================================================
// Analytics (Division 5)
// ============================================================================

export async function getAnalyticsOverview(
  clientId?: string,
): Promise<AnalyticsOverview | null> {
  try {
    if (!clientId) {
      // Aggregate from all clients
      const clients = await getClientsRich();
      const totalSessions = clients.reduce(
        (s, c) => s + Number(c.kpi?.sessions30d ?? 0),
        0,
      );
      const totalBounce =
        clients.length > 0
          ? clients.reduce((s, c) => s + Number(c.kpi?.bounceRate30d ?? 0), 0) /
            clients.length
          : 0;
      const totalConv = clients.reduce(
        (s, c) => s + Number(c.kpi?.funnelConversions30d ?? 0),
        0,
      );
      return {
        sessions30d: totalSessions,
        bounceRate: totalBounce,
        conversions30d: totalConv,
        conversionRate: totalSessions > 0 ? totalConv / totalSessions : 0,
      };
    }
    const data = await serverFetch<{
      ads_metrics_30d?: unknown[];
      conversion_funnel?: Array<{ step?: string; count?: number }>;
      attribution_events?: Array<{ source?: string; count?: number }>;
    }>(`/api/admin/analytics/${clientId}`);
    return {
      funnelSteps: (data.conversion_funnel ?? []).map((s) => ({
        step: s.step ?? "—",
        count: Number(s.count ?? 0),
      })),
      topSources: (data.attribution_events ?? []).slice(0, 6).map((s) => ({
        source: s.source ?? "unknown",
        sessions: Number(s.count ?? 0),
      })),
    };
  } catch (err) {
    console.error("[admin] getAnalyticsOverview failed:", err);
    return null;
  }
}

// ============================================================================
// Mutations — Worker & Cron actions
// ============================================================================

// ============================================================================
// Mutations — Cron + Approval actions
// ============================================================================

export async function runCron(name: string): Promise<{ ok: boolean; error?: string; message?: string } | null> {
  try {
    const r = await serverFetch<{ success?: boolean; error?: string; message?: string }>(
      "/api/admin/crons/run",
      { method: "POST", body: { name } },
    );
    if (r?.error) return { ok: false, error: r.error, message: r.message };
    return { ok: true, message: r?.message ?? "Cron started" };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

// ============================================================================
// Cron toggle (enable/disable)
// ============================================================================

export async function toggleCron(
  name: string,
  enabled: boolean,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await serverFetch<{ ok?: boolean; error?: string }>(
      "/api/admin/crons/toggle",
      // Backend schema: cronToggle expects `job_name` (not `name`)
      { method: "POST", body: { job_name: name, enabled } },
    );
    if (r?.error) return { ok: false, error: r.error };
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "unknown",
    };
  }
}

// ============================================================================
// Client onboarding
// ============================================================================

export interface ClientOnboardPayload {
  nama: string;
  email: string;
  domain: string;
  layanan: string[];
  whatsapp_number?: string;
  telegram_chat_id?: string;
  email_reporting?: string;
  ga4_property_id?: string;
  gsc_site_url?: string;
  google_ads_customer_id?: string;
  meta_ad_account_id?: string;
}

export interface ClientOnboardResult {
  ok: boolean;
  clientId?: string;
  error?: { code: string; message: string };
}

export async function onboardClient(
  payload: ClientOnboardPayload,
): Promise<ClientOnboardResult | null> {
  try {
    const r = await serverFetch<{
      ok?: boolean;
      clientId?: string;
      result?: { clientId?: string };
      error?: { code: string; message: string };
    }>("/api/admin/clients/onboard", {
      method: "POST",
      body: payload,
    });
    const cid = r?.clientId ?? r?.result?.clientId;
    if (cid) return { ok: true, clientId: cid };
    if (r?.error) return { ok: false, error: r.error };
    return { ok: false, error: { code: "UNKNOWN", message: "Unknown" } };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown";
    return { ok: false, error: { code: "EXCEPTION", message: msg } };
  }
}

// ============================================================================
// OAuth self-service
// ============================================================================

export interface OAuthExchangePayload {
  code: string;
  service?: string;
  client_id?: string;
}

export interface OAuthExchangeResult {
  ok: boolean;
  error?: { code: string; message: string };
  message?: string;
}

export async function exchangeOAuthCode(
  payload: OAuthExchangePayload,
): Promise<OAuthExchangeResult | null> {
  try {
    const r = await serverFetch<OAuthExchangeResult>(
      "/api/admin/credentials/oauth/exchange",
      { method: "POST", body: payload },
    );
    return r;
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "EXCEPTION",
        message: err instanceof Error ? err.message : "unknown",
      },
    };
  }
}

export interface OAuthUrlResult {
  url: string;
  platform: string;
  scopes: string[];
}

export async function getOAuthUrl(
  service: string,
): Promise<OAuthUrlResult | null> {
  try {
    const r = await serverFetch<OAuthUrlResult>(
      `/api/admin/credentials/oauth/url?service=${encodeURIComponent(service)}`,
    );
    return r;
  } catch (err) {
    // Fallback to platform param
    try {
      const r2 = await serverFetch<OAuthUrlResult>(
        `/api/admin/credentials/oauth/url?platform=${encodeURIComponent(service)}`,
      );
      return r2;
    } catch {
      return null;
    }
  }
}

export async function testCredentialConnection(
  service: string,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  try {
    const r = await serverFetch<{ ok?: boolean; error?: string; message?: string }>(
      "/api/admin/credentials/check",
      { method: "POST", body: { service } },
    );
    if (r?.error) return { ok: false, error: r.error };
    return { ok: true, message: r?.message };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "unknown" };
  }
}

// ─── Diagnosis ───
export async function runDiagnosis(clientId: string) { return apiPost(`/api/admin/diagnosis/${clientId}/run`, {}) }
export async function getDiagnosisStatus(clientId: string) { return apiGet(`/api/admin/diagnosis/${clientId}/status`) }
export async function getDiagnosisReport(clientId: string) { return apiGet(`/api/admin/diagnosis/${clientId}/report`) }
export async function getDiagnosisKpis(clientId: string) { return apiGet(`/api/admin/diagnosis/${clientId}/kpis`) }
export async function getDiagnosisIssues(clientId: string) { return apiGet(`/api/admin/diagnosis/issues/${clientId}`) }
export async function resolveDiagnosisIssue(issueId: string) { return apiPost(`/api/admin/diagnosis/issues/${issueId}/resolve`, {}) }
export async function getDiagnosisRecommendations(clientId: string) { return apiGet(`/api/admin/diagnosis/recommendations/${clientId}`) }
export async function getConversionVerification(clientId: string) { return apiGet(`/api/admin/diagnosis/conversion-verification/${clientId}`) }

// ─── Client Deep ───
export async function updateClient(clientId: string, data: Record<string, unknown>) { return apiPut(`/api/admin/clients/${clientId}`, data) }
export async function deleteClient(clientId: string) { return apiDelete(`/api/admin/clients/${clientId}`) }
export async function pauseClient(clientId: string) { return apiPost(`/api/admin/clients/${clientId}/pause`, {}) }
export async function resumeClient(clientId: string) { return apiPost(`/api/admin/clients/${clientId}/resume`, {}) }
export async function getClientNotes(clientId: string) { return apiGet(`/api/admin/clients/${clientId}/notes`) }
export async function addClientNote(clientId: string, content: string) { return apiPost(`/api/admin/clients/${clientId}/notes`, { content }) }
export async function getClientTimeline(clientId: string) { return apiGet(`/api/admin/clients/${clientId}/timeline`) }
export async function getClientBudget(clientId: string) { return apiGet(`/api/admin/clients/${clientId}/budget`) }

// ─── Strategy Deep ───
export async function getStrategyCompare(clientId: string) { return apiGet(`/api/admin/strategy/compare?clientId=${clientId}`) }
export async function getStrategyCompareByIds(id1: number, id2: number): Promise<StrategyComparePairResponse | null> {
  try { return await clientFetch<StrategyComparePairResponse>(`/api/admin/strategy/compare?id1=${id1}&id2=${id2}`); }
  catch (err) { console.error("[admin] getStrategyCompareByIds failed:", err); return null; }
}
export async function getStrategyHistory(clientId?: string, limit = 50): Promise<StrategyHistoryResponse | null> {
  try {
    const params = new URLSearchParams();
    if (clientId) params.set("client_id", clientId);
    params.set("limit", String(Math.min(limit, 200)));
    return await clientFetch<StrategyHistoryResponse>(`/api/admin/strategy/history?${params.toString()}`);
  } catch (err) {
    console.error("[admin] getStrategyHistory failed:", err);
    return null;
  }
}
export async function getStrategyTimeline(clientId?: string, limit = 100): Promise<StrategyTimelineResponse | null> {
  try {
    const params = new URLSearchParams();
    if (clientId) params.set("client_id", clientId);
    params.set("limit", String(Math.min(limit, 500)));
    return await clientFetch(`/api/admin/strategy/timeline?${params.toString()}`);
  } catch (err) {
    console.error("[admin] getStrategyTimeline failed:", err);
    return null;
  }
}
export async function getStrategyEvolve(clientId: string) { return apiGet(`/api/admin/strategy/evolve?clientId=${clientId}`) }
export async function getStrategyProof(clientId: string) { return apiGet(`/api/admin/strategy/proof?clientId=${clientId}`) }
export async function executeStrategy(data: Record<string, unknown>) { return apiPost('/api/admin/strategy/execute', data) }
export async function parseStrategy(text: string) { return apiPost('/api/admin/strategy/parse', { text }) }
export async function getStrategyPatterns() { return apiGet('/api/admin/strategy/patterns') }
export async function getPlaybookDetail(niche: string) { return apiGet(`/api/admin/playbooks/${encodeURIComponent(niche)}`) }
export async function applyPlaybook(playbookId: string, clientId: string) { return apiPost(`/api/admin/strategy/playbooks/${playbookId}/apply`, { clientId }) }
export async function getRollbackJobs(): Promise<StrategyRollbackJobsResponse | null> {
  try { return await clientFetch<StrategyRollbackJobsResponse>('/api/admin/strategy/rollback-jobs'); }
  catch (err) { console.error("[admin] getRollbackJobs failed:", err); return null; }
}
export async function executeRollback(jobId: string) { return apiPost(`/api/admin/strategy/rollback-jobs/${jobId}/execute`, {}) }
export async function getSheetPending(): Promise<StrategySheetPendingResponse | null> {
  try { return await clientFetch<StrategySheetPendingResponse>('/api/admin/strategy/sheet-pending'); }
  catch (err) { console.error("[admin] getSheetPending failed:", err); return null; }
}
export async function forceSheetRetry(itemId: string | number) { return apiPost(`/api/admin/strategy/sheet-pending/${itemId}/retry`, {}) }
export async function triggerStrategyDailyRun() { return apiPost('/api/admin/strategy/daily-run', {}) }
export async function getStrategyConfidence() { return apiGet('/api/admin/strategy/confidence') }
export async function getStrategyDeepInsights(): Promise<StrategyDeepInsightsResponse | null> {
  try { return await clientFetch<StrategyDeepInsightsResponse>('/api/admin/strategy/deep-insights'); }
  catch (err) { console.error("[admin] getStrategyDeepInsights failed:", err); return null; }
}
export async function getStrategyDeepInsightsClient(clientId: string): Promise<StrategyDeepInsight | null> {
  try { return await clientFetch<StrategyDeepInsight>(`/api/admin/strategy/deep-insights/${clientId}`); }
  catch (err) { console.error("[admin] getStrategyDeepInsightsClient failed:", err); return null; }
}
export async function applyStrategyInsight(clientId: string, insight: { category?: string; finding?: string; recommendation?: string }) {
  return apiPost('/api/admin/strategy/deep-insights/apply', { clientId, ...insight });
}
export async function getScoringRuns(): Promise<StrategyScoringRunsResponse | null> {
  try { return await clientFetch<StrategyScoringRunsResponse>('/api/admin/strategy/scoring-runs'); }
  catch (err) { console.error("[admin] getScoringRuns failed:", err); return null; }
}
export async function getStrategyAuditLog(): Promise<StrategyAuditLogResponse | null> {
  try { return await clientFetch<StrategyAuditLogResponse>('/api/admin/strategy/audit-log'); }
  catch (err) { console.error("[admin] getStrategyAuditLog failed:", err); return null; }
}
export async function generateStrategy(clientId: string) { return apiPost('/api/admin/strategy/generate', { clientId }) }

// ─── Google Ads Deep ───
export async function getAdsDiagnosis(clientId: string) { return apiGet(`/api/admin/ads/diagnosis/${clientId}`) }
export async function runAdsDiagnosis(clientId: string) { return apiPost(`/api/admin/ads/diagnosis/${clientId}/run`, {}) }
export async function getSearchTerms(clientId: string) { return apiGet(`/api/admin/ads/search-terms/${clientId}`) }
export async function getAdsNegativeKeywords(clientId: string) { return apiGet(`/api/admin/ads/negative-keywords/${clientId}`) }
export async function approveNegativeKeyword(clientId: string, keywordId: string) { return apiPost(`/api/admin/ads/negative-keywords/${clientId}/approve`, { keywordId }) }
export async function getAuctionInsights(clientId: string) { return apiGet(`/api/admin/ads/auction-insights/${clientId}`) }

// ─── Meta Ads Deep ───
export async function getMetaSummary(clientId: string) { return apiGet(`/api/admin/meta/summary/${clientId}`) }
export async function getMetaCampaignAudit(clientId: string) { return apiGet(`/api/admin/meta/campaign-audit/${clientId}`) }
export async function getMetaDailyInsight(clientId: string) { return apiGet(`/api/admin/meta/daily-insight/${clientId}`) }
export async function getMetaWeeklyInsight(clientId: string) { return apiGet(`/api/admin/meta/weekly-insight/${clientId}`) }
export async function getMetaAudiences() { return apiGet('/api/admin/meta/audiences') }

// ─── SEO Deep ───
export async function getGscIndexing(clientId: string) { return apiGet(`/api/admin/seo/gsc/indexing/${clientId}`) }
export async function getGscKeywords(clientId: string) { return apiGet(`/api/admin/seo/gsc/keywords/${clientId}`) }
export async function getSeoBacklinks(clientId: string) { return apiGet(`/api/admin/seo/backlinks/${clientId}`) }
export async function submitBacklink(clientId: string, data: Record<string, unknown>) { return apiPost(`/api/admin/seo/backlinks/${clientId}/submit`, data) }
export async function getRankTracking(clientId: string) { return apiGet(`/api/admin/seo/rank-tracking/${clientId}`) }

// ─── Analytics Deep ───
export async function getGa4Client(clientId: string) { return apiGet(`/api/admin/analytics/ga4/${clientId}`) }
export async function getAnalyticsFunnel(clientId: string) { return apiGet(`/api/admin/analytics/funnel/${clientId}`) }
export async function getAnalyticsSessions(clientId: string) { return apiGet(`/api/admin/analytics/sessions/${clientId}`) }
export async function getHourlyMetrics() { return apiGet('/api/admin/analytics/hourly') }
export async function getDailyActivity() { return apiGet('/api/admin/analytics/daily-activity') }

// ─── Outbound Deep ───
export async function createOutboundCampaign(data: Record<string, unknown>) { return apiPost('/api/admin/outbound/campaigns', data) }
export async function updateOutboundCampaign(id: string, data: Record<string, unknown>) { return apiPut(`/api/admin/outbound/campaigns/${id}`, data) }
export async function deleteOutboundCampaign(id: string) { return apiDelete(`/api/admin/outbound/campaigns/${id}`) }
export async function importProspects(data: Record<string, unknown>) { return apiPost('/api/admin/outbound/prospects/import', data) }
export async function addToDnc(data: Record<string, unknown>) { return apiPost('/api/admin/outbound/dnc', data) }
export async function updateOutboundSmtp(data: Record<string, unknown>) { return apiPut('/api/admin/outbound/smtp', data) }
export async function createEmailTemplate(data: Record<string, unknown>) { return apiPost('/api/admin/outbound/templates', data) }
export async function updateEmailTemplate(id: string, data: Record<string, unknown>) { return apiPut(`/api/admin/outbound/templates/${id}`, data) }

// ─── Notifications Deep ───
export async function getNotifications() { return apiGet('/api/admin/notifications') }
export async function getNotificationDetail(id: string) { return apiGet(`/api/admin/notifications/${id}`) }
export async function markNotificationRead(id: string) { return apiPost(`/api/admin/notifications/${id}/read`, {}) }
export async function markAllNotificationsRead() { return apiPost('/api/admin/notifications/read-all', {}) }
export async function sendCustomNotification(data: Record<string, unknown>) { return apiPost('/api/admin/notifications/send', data) }
export async function getPendingNotifications() { return apiGet('/api/admin/notifications/pending') }

// ─── Credentials Deep ───
export async function testAllCredentials() { return apiPost('/api/admin/credentials/test-all', {}) }
export async function getCredentialQuota() { return apiGet('/api/admin/credentials/quota') }
export async function refreshCredential(id: string) { return apiPost(`/api/admin/credentials/${id}/refresh`, {}) }

// ─── RAG Deep ───
export async function queryRag(data: Record<string, unknown>) { return apiPost('/api/admin/rag/query', data) }
export async function learnRag(data: Record<string, unknown>) { return apiPost('/api/admin/rag/learn', data) }

// ─── Terminal Deep ───
export async function executeTerminalCommand(command: string) { return apiPost('/api/admin/terminal/execute', { command }) }
export async function clearTerminal() { return apiPost('/api/admin/terminal/clear', {}) }

// ─── LLM Deep ───
export async function getLlmModels() { return apiGet('/api/admin/llm/models') }
export async function testLlmConnection() { return apiPost('/api/admin/llm/test', {}) }

// ─── Market/Competitors Deep ───
export async function getMarketResearchApi() { return apiGet('/api/admin/market/research') }
export async function getMarketResearchClient(clientId: string) { return apiGet(`/api/admin/market/research/${clientId}`) }
export async function triggerMarketResearch(clientId: string) { return apiPost('/api/admin/market/research/trigger', { clientId }) }
export async function getCompetitorDetail(id: string) { return apiGet(`/api/admin/competitors/${id}`) }
export async function getCompetitorMovements() { return apiGet('/api/admin/competitors/movements') }
export async function getCompetitorSnapshots(clientId: string) { return apiGet(`/api/admin/competitors/snapshots/${clientId}`) }
export async function addCompetitor(clientId: string, data: Record<string, unknown>) { return apiPost(`/api/admin/competitors/${clientId}/add`, data) }
export async function removeCompetitor(clientId: string, domain: string) { return apiDelete(`/api/admin/competitors/${clientId}/${encodeURIComponent(domain)}`) }
export async function dismissCompetitiveAlert(alertId: string) { return apiPost(`/api/admin/competitive-alerts/${alertId}/dismiss`, {}) }
export async function getNicheBenchmarks() { return apiGet('/api/admin/market/benchmarks') }
export async function getNicheComparison(clientId: string) { return apiGet(`/api/admin/niche-comparison/${clientId}`) }
export async function runCompetitorIntelligence() { return apiPost('/api/admin/competitor-intelligence/run', {}) }

/**
 * Trigger an onboarding-style website re-scrape for a client.
 * POST /api/admin/clients/onboard with the client's domain.
 */
export async function runOnboardingScraper(
  clientId: string,
  domain?: string,
): Promise<{ ok?: boolean; message?: string; error?: string } | null> {
  try {
    return await apiPost("/api/admin/clients/onboard", {
      client_id: clientId,
      domain,
      mode: "rescrape",
    });
  } catch (err) {
    console.error("[admin] runOnboardingScraper failed:", err);
    return null;
  }
}

// ─── Supervision Deep ───
export async function resetSupervisionWorker(worker: string) { return apiPost(`/api/admin/supervision/reset/${encodeURIComponent(worker)}`, {}) }
export async function getSupervisionAuditLog() { return apiGet('/api/admin/supervision/audit-log') }
export async function getSupervisionCredentialStatus() { return apiGet('/api/admin/supervision/credential-status') }

// ─── LP Audit Deep ───
export async function runLpAudit(clientId: string) { return apiPost(`/api/admin/lp-audit/${clientId}/run`, {}) }
export async function rerunLpAudit(clientId: string) { return apiPost(`/api/admin/lp-audit/${clientId}/re-run`, {}) }
export async function getLpAuditReport(clientId: string) { return apiGet(`/api/admin/lp-audit/${clientId}/report`) }

// ─── Skills/Settings ───
export async function getSkills() { return apiGet('/api/admin/skills') }
export async function toggleSkill(name: string) { return apiPost(`/api/admin/skills/${encodeURIComponent(name)}/toggle`, {}) }
export async function getShortcuts() { return apiGet('/api/admin/shortcuts') }

// ─── Briefing/Reports Deep ───
export async function sendBriefing(data: Record<string, unknown>) { return apiPost('/api/admin/briefing/send', data) }
export async function resendBriefing(id: string) { return apiPost(`/api/admin/briefing/${id}/resend`, {}) }
export async function downloadReport(id: string) { return apiGet(`/api/admin/reports/${id}/download`) }
export async function getWeeklyReports() { return apiGet('/api/admin/reports/weekly') }
export async function getMonthlyReports() { return apiGet('/api/admin/reports/monthly') }
export async function getPortfolioSummary() { return apiGet('/api/admin/reports/portfolio') }
export async function submitReportFeedback(id: string, data: Record<string, unknown>) { return apiPost(`/api/admin/reports/${id}/feedback`, data) }

// ─── Import History ───
export async function getImportHistory() { return apiGet('/api/admin/import-history') }
export async function importClientData(clientId: string, data: Record<string, unknown>) { return apiPost(`/api/admin/clients/${clientId}/import-data`, data) }

// ─── Client Provisioning ───
export async function provisionDrive(clientId: string) { return apiPost(`/api/admin/clients/${clientId}/provision-drive`, {}) }
export async function syncSeoKeywords(clientId: string, data: Record<string, unknown>) { return apiPost(`/api/admin/clients/${clientId}/seo-keywords`, data) }

// ─── System ───
export async function getSystemHealth() { return apiGet('/api/admin/system-health') }
export async function getMetrics() { return apiGet('/api/admin/metrics') }
export async function triggerSelfHeal() { return apiPost('/api/admin/system/self-heal', {}) }
export async function getExternalApiHealth() { return apiGet('/api/admin/external-api-health') }

// ─── Misc ───
export async function getCronMetrics() { return apiGet('/api/admin/cron/metrics') }
export async function getCronLocks() { return apiGet('/api/admin/cron/locks') }
export async function unlockCron(task: string) { return apiPost(`/api/admin/cron/${encodeURIComponent(task)}/unlock`, {}) }
export async function getWorkerLogs() { return apiGet('/api/admin/worker-logs') }
export async function getDivisionScores() { return apiGet('/api/admin/division-scores') }
export async function getDivisionHealth() { return apiGet('/api/admin/division-health') }
export async function getSystemLogs() { return apiGet('/api/admin/logs') }
export async function getSheetAudit() { return apiGet('/api/admin/sheet-audit') }
export async function getAccessReadiness() { return apiGet('/api/admin/access-readiness') }
export async function getSkillCompliance() { return apiGet('/api/admin/skill-compliance') }
export async function getClientsSyncMatrix() { return apiGet('/api/admin/clients-sync-matrix') }
export async function dispatchQueue(data: Record<string, unknown>) { return apiPost('/api/admin/queues/dispatch', data) }
export async function processQueue() { return apiPost('/api/admin/queues/process', {}) }
export async function promoteQueueItem(id: string) { return apiPost(`/api/admin/queues/promote/${id}`, {}) }
export async function escalateQueueItem(id: string, data: Record<string, unknown>) { return apiPost(`/api/admin/queues/${id}/escalate`, data) }
export async function delegateQueueItem(id: string, worker: string) { return apiPost(`/api/admin/queues/${id}/delegate`, { delegated_worker: worker }) }
export async function getQueueHistory(id: string) { return apiGet(`/api/admin/queues/${id}/history`) }
export async function getQueueOutput(id: string) { return apiGet(`/api/admin/queues/${id}/output`) }
export async function cleanStaleQueues() { return apiPost('/api/admin/queues/clean-stale', {}) }
export async function purgeDeadLetter() { return apiPost('/api/admin/queues/purge-dead-letter', {}) }

// ============================================================================
// LLM Brain — Provider switcher, config, test playground, usage, call log
// ============================================================================

/**
 * GET /api/admin/brain/providers
 * Returns the public provider registry with available models + default model.
 */
export async function getBrainProviders(): Promise<BrainProvider[]> {
  try {
    const raw = await serverFetch<{ providers?: BrainProvider[] }>(
      "/api/admin/brain/providers",
    );
    return raw?.providers ?? [];
  } catch (err) {
    console.error("[admin] getBrainProviders failed:", err);
    return [];
  }
}

/**
 * GET /api/admin/brain/config
 * Returns the currently active brain provider + masked key + fallback chain.
 */
export async function getBrainConfig(): Promise<BrainConfig | null> {
  try {
    return await serverFetch<BrainConfig>("/api/admin/brain/config");
  } catch (err) {
    console.error("[admin] getBrainConfig failed:", err);
    return null;
  }
}

/**
 * PUT /api/admin/brain/config
 * Update the active provider, model, and/or api_key. Pass clear_api_key=true
 * to wipe the saved key. The api_key itself is never echoed back.
 */
export async function updateBrainConfig(
  payload: BrainConfigUpdatePayload,
): Promise<BrainConfigUpdateResponse | null> {
  try {
    return await serverFetch<BrainConfigUpdateResponse>(
      "/api/admin/brain/config",
      { method: "PUT", body: payload },
    );
  } catch (err) {
    console.error("[admin] updateBrainConfig failed:", err);
    return null;
  }
}

/**
 * POST /api/admin/brain/test
 * Run a single prompt through the active (or override) brain provider.
 */
export async function testBrain(
  body: {
    prompt: string;
    systemPrompt?: string;
    provider?: string;
    model?: string;
    apiKey?: string;
    maxTokens?: number;
    temperature?: number;
  },
): Promise<BrainTestResponse | null> {
  try {
    return await serverFetch<BrainTestResponse>(
      "/api/admin/brain/test",
      { method: "POST", body },
    );
  } catch (err) {
    console.error("[admin] testBrain failed:", err);
    return null;
  }
}

// NOTE: getBrainUsageStats() and getBrainCallLog() live in
// `brain-stats.server.ts` because they shell out to `sqlite3` and must not be
// bundled into the client. Import them directly from that module in RSC pages.
