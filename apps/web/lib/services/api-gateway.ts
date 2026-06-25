import { serverFetch, clientFetch } from "@/lib/api/client";
import type {
  DashboardData,
  BrainQueueResponse,
  HumanQueueResponse,
  WorkerQueueResponse,
  QueuesAggregateResponse,
  ActionCenterResponse,
  WorkerStatusItem,
  SystemAlertsResponse,
  ClientRowBasic,
  ClientRow,
  HealthScoreResponse,
  HealthSummaryResponse,
  ChannelGoogleAdsSummaryResponse,
  ChannelSeoSummaryResponse,
  OutboundDashboardResponse,
  QueuesAggregateStats,
} from "@/lib/api/types";

type CacheEntry = { data: unknown; ts: number };

type CachePolicy = "hot" | "warm" | "cold";

const TTL: Record<CachePolicy, number> = {
  hot: 30_000,   // 30s — alerts, queues, action center
  warm: 120_000, // 2min — workers, channels, dashboard
  cold: 300_000, // 5min — clients, reports, history
};

function log(level: "error" | "warn", msg: string, err?: unknown) {
  const prefix = "[api-gateway]";
  const detail = err instanceof Error ? err.message : err ? String(err) : "";
  if (level === "error") console.error(`${prefix} ${msg}${detail ? `: ${detail}` : ""}`);
  else console.warn(`${prefix} ${msg}${detail ? `: ${detail}` : ""}`);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export class ApiGateway {
  private cache = new Map<string, CacheEntry>();

  private cacheKey(path: string, params?: Record<string, string | number | boolean | undefined | null>): string {
    if (!params || Object.keys(params).length === 0) return path;
    const qs = Object.entries(params)
      .filter(([, v]) => v != null && v !== "")
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`);
    return `${path}?${qs.join("&")}`;
  }

  /** Generic server-side GET with caching, retry, and null fallback. */
  async get<T>(path: string, options?: {
    params?: Record<string, string | number | boolean | undefined | null>;
    ttl?: CachePolicy;
  }): Promise<T | null> {
    const key = this.cacheKey(path, options?.params);
    const cached = this.cache.get(key);
    const ttl = TTL[options?.ttl ?? "warm"];
    if (cached && Date.now() - cached.ts < ttl) {
      return cached.data as T;
    }

    // Attempt with 1 retry on 5xx
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const data = await serverFetch<T>(path, {
          query: options?.params as Record<string, string | number | boolean | undefined | null>,
        });
        this.cache.set(key, { data, ts: Date.now() });
        return data;
      } catch (err) {
        const isServerError = err instanceof Error && err.message.includes("5");
        if (attempt === 0 && isServerError) {
          log("warn", `Retry ${path} after server error`);
          await sleep(500);
          continue;
        }
        log("error", `GET ${path} failed`, err);
        return null;
      }
    }
    return null;
  }

  /** Client-side GET variant (browser forwards cookies). */
  async getClient<T>(path: string, options?: {
    params?: Record<string, string | number | boolean | undefined | null>;
    ttl?: CachePolicy;
  }): Promise<T | null> {
    const key = `client:${this.cacheKey(path, options?.params)}`;
    const cached = this.cache.get(key);
    const ttl = TTL[options?.ttl ?? "warm"];
    if (cached && Date.now() - cached.ts < ttl) {
      return cached.data as T;
    }

    try {
      const data = await clientFetch<T>(path, {
        query: options?.params as Record<string, string | number | boolean | undefined | null>,
      });
      this.cache.set(key, { data, ts: Date.now() });
      return data;
    } catch (err) {
      log("error", `GET(client) ${path} failed`, err);
      return null;
    }
  }

  /** Invalidate cache — all, or by path pattern. */
  invalidate(pattern?: string): void {
    if (!pattern) { this.cache.clear(); return; }
    for (const key of this.cache.keys()) {
      if (key.includes(pattern)) this.cache.delete(key);
    }
  }

  /** POST with invalidation of related cached GETs. */
  async post<T>(path: string, body?: unknown, invalidatePattern?: string): Promise<T | null> {
    try {
      const data = await serverFetch<T>(path, { method: "POST", body: body as Record<string, unknown> });
      this.invalidate(invalidatePattern ?? path);
      return data;
    } catch (err) {
      log("error", `POST ${path} failed`, err);
      return null;
    }
  }

  /** Client-side POST. */
  async postClient<T>(path: string, body?: unknown, invalidatePattern?: string): Promise<T | null> {
    try {
      const data = await clientFetch<T>(path, { method: "POST", body: body as Record<string, unknown> });
      this.invalidate(invalidatePattern ?? path);
      return data;
    } catch (err) {
      log("error", `POST(client) ${path} failed`, err);
      return null;
    }
  }

  // ───────────────────────────────────
  // DASHBOARD
  // ───────────────────────────────────

  async getDashboard(): Promise<DashboardData | null> {
    return this.get<DashboardData>("/api/admin/dashboard-combined", { ttl: "warm" });
  }

  async getActionCenter(): Promise<ActionCenterResponse | null> {
    return this.get<ActionCenterResponse>("/api/admin/action-center", { ttl: "hot" });
  }

  // ───────────────────────────────────
  // QUEUES
  // ───────────────────────────────────

  async getQueuesBrain(): Promise<BrainQueueResponse | null> {
    return this.get<BrainQueueResponse>("/api/admin/queues/brain", { ttl: "hot" });
  }

  async getQueuesHuman(): Promise<HumanQueueResponse | null> {
    return this.get<HumanQueueResponse>("/api/admin/queues/human", { ttl: "hot" });
  }

  async getQueuesWorker(): Promise<WorkerQueueResponse | null> {
    return this.get<WorkerQueueResponse>("/api/admin/queues/worker", { ttl: "hot" });
  }

  async getQueuesStats(): Promise<QueuesAggregateResponse | null> {
    return this.get<QueuesAggregateResponse>("/api/admin/queues/stats", { ttl: "hot" });
  }

  async getStaleTriage(staleHours = 24): Promise<{ items: any[] } | null> {
    return this.get<{ items: any[] }>("/api/admin/queues/stale-triage", {
      params: { staleHours },
      ttl: "warm",
    });
  }

  /** Aggregation: all queue endpoints in one call (replaces 4 separate calls). */
  async getQueuesAggregate(): Promise<{
    brain: BrainQueueResponse | null;
    human: HumanQueueResponse | null;
    worker: WorkerQueueResponse | null;
    stats: QueuesAggregateResponse | null;
  }> {
    const [brain, human, worker, stats] = await Promise.all([
      this.getQueuesBrain(),
      this.getQueuesHuman(),
      this.getQueuesWorker(),
      this.getQueuesStats(),
    ]);
    return { brain, human, worker, stats };
  }

  // ───────────────────────────────────
  // WORKERS
  // ───────────────────────────────────

  async getWorkers(): Promise<{ workers?: any[] } | null> {
    return this.get<{ workers?: any[] }>("/api/admin/workers", { ttl: "hot" });
  }

  async getWorkersStatus(): Promise<WorkerStatusItem[] | null> {
    return this.get<WorkerStatusItem[]>("/api/admin/workers/status", { ttl: "hot" });
  }

  // ───────────────────────────────────
  // ALERTS
  // ───────────────────────────────────

  async getAlerts(params?: { clientId?: string; limit?: number }): Promise<SystemAlertsResponse | null> {
    return this.get<SystemAlertsResponse>("/api/admin/alerts", {
      params: params as Record<string, string | number | boolean | undefined | null>,
      ttl: "hot",
    });
  }

  async getAlertsSummary(): Promise<any | null> {
    return this.get<any>("/api/admin/alerts/summary", { ttl: "hot" });
  }

  async getAlertsCount(): Promise<number | null> {
    return this.get<number>("/api/admin/alerts/count", { ttl: "hot" });
  }

  async getAlertTypes(): Promise<any | null> {
    return this.get<any>("/api/admin/notifications/alert-types", { ttl: "warm" });
  }

  async getAlertCountByLevel(): Promise<any | null> {
    return this.get<any>("/api/admin/notifications/count-by-level", { ttl: "warm" });
  }

  /** Alert mutations */
  async acknowledgeAlert(id: number): Promise<any | null> {
    return this.post<any>(`/api/admin/alerts/${id}/acknowledge`, undefined, "alerts");
  }

  async resolveAlert(id: number): Promise<any | null> {
    return this.post<any>(`/api/admin/alerts/${id}/resolve`, undefined, "alerts");
  }

  // ───────────────────────────────────
  // CLIENTS
  // ───────────────────────────────────

  async getClients(): Promise<ClientRowBasic[] | null> {
    const res = await this.get<{ clients: ClientRowBasic[] }>("/api/admin/clients", { ttl: "cold" });
    return res?.clients ?? null;
  }

  async getClientsRich(): Promise<ClientRow[] | null> {
    return this.get<ClientRow[]>("/api/admin/clients-rich", { ttl: "cold" });
  }

  async getClientDetail(id: string): Promise<ClientRowBasic | null> {
    return this.get<ClientRowBasic>(`/api/admin/clients/${id}`, { ttl: "cold" });
  }

  async getClientAdsDetail(id: string): Promise<any | null> {
    return this.get<any>(`/api/admin/clients/${id}/ads-detail`, { ttl: "warm" });
  }

  async getClientSeoDetail(id: string): Promise<any | null> {
    return this.get<any>(`/api/admin/clients/${id}/seo-detail`, { ttl: "warm" });
  }

  async getClientDataStatus(id: string): Promise<any | null> {
    return this.get<any>(`/api/admin/clients/${id}/data-status`, { ttl: "warm" });
  }

  async getClientAiInsights(id: string): Promise<any | null> {
    return this.get<any>(`/api/admin/clients/${id}/ai-insights`, { ttl: "warm" });
  }

  async getClientWorkers(id: string): Promise<any | null> {
    return this.get<any>(`/api/admin/clients/${id}/workers`, { ttl: "hot" });
  }

  /** Aggregation: all client sub-pages in one call. */
  async getClientAggregate(id: string): Promise<{
    detail: ClientRowBasic | null;
    dataStatus: any | null;
    aiInsights: any | null;
  }> {
    const [detail, dataStatus, aiInsights] = await Promise.all([
      this.getClientDetail(id),
      this.getClientDataStatus(id),
      this.getClientAiInsights(id),
    ]);
    return { detail, dataStatus, aiInsights };
  }

  // ───────────────────────────────────
  // CHANNELS
  // ───────────────────────────────────

  async getGoogleAdsSummary(): Promise<ChannelGoogleAdsSummaryResponse | null> {
    return this.get<ChannelGoogleAdsSummaryResponse>("/api/admin/channels/google-ads/summary", { ttl: "warm" });
  }

  async getSeoSummary(): Promise<ChannelSeoSummaryResponse | null> {
    return this.get<ChannelSeoSummaryResponse>("/api/admin/channels/seo/summary", { ttl: "warm" });
  }

  async getMetaAdsSummary(): Promise<any | null> {
    return this.get<any>("/api/admin/channels/meta-ads/summary", { ttl: "warm" });
  }

  async getWhatsappSummary(): Promise<any | null> {
    return this.get<any>("/api/admin/channels/whatsapp/summary", { ttl: "warm" });
  }

  async getEmailSummary(): Promise<any | null> {
    return this.get<any>("/api/admin/channels/email/summary", { ttl: "warm" });
  }

  // ───────────────────────────────────
  // OUTBOUND
  // ───────────────────────────────────

  async getOutboundDashboard(): Promise<OutboundDashboardResponse | null> {
    return this.get<OutboundDashboardResponse>("/api/admin/outbound/dashboard", { ttl: "warm" });
  }

  async getOutboundDnc(limit = 50): Promise<{ items?: any[] } | null> {
    return this.get<{ items?: any[] }>("/api/admin/outbound/dnc", {
      params: { limit },
      ttl: "warm",
    });
  }

  async getOutboundTemplates(): Promise<{ templates?: any[] } | null> {
    return this.get<{ templates?: any[] }>("/api/admin/outbound/templates", { ttl: "cold" });
  }

  async getOutboundSmtpProfiles(): Promise<{ profiles?: any[] } | null> {
    return this.get<{ profiles?: any[] }>("/api/admin/outbound/smtp-profiles", { ttl: "cold" });
  }

  /** Aggregation: all outbound data in one parallel call. */
  async getOutboundAggregate(): Promise<{
    dashboard: OutboundDashboardResponse | null;
    dnc: { items?: any[] } | null;
    templates: { templates?: any[] } | null;
    smtp: { profiles?: any[] } | null;
  }> {
    const [dashboard, dnc, templates, smtp] = await Promise.all([
      this.getOutboundDashboard(),
      this.getOutboundDnc(),
      this.getOutboundTemplates(),
      this.getOutboundSmtpProfiles(),
    ]);
    return { dashboard, dnc, templates, smtp };
  }

  // ───────────────────────────────────
  // BRIEFING
  // ───────────────────────────────────

  async getBriefing(): Promise<any | null> {
    return this.get<any>("/api/admin/briefing", { ttl: "warm" });
  }

  async getBriefingHistory(): Promise<any | null> {
    return this.get<any>("/api/admin/briefing/history", { ttl: "cold" });
  }

  async sendBriefing(body?: unknown): Promise<any | null> {
    return this.post<any>("/api/admin/briefing/send", body, "briefing");
  }

  // ───────────────────────────────────
  // COMPETITORS
  // ───────────────────────────────────

  async getCompetitors(clientId: string): Promise<any | null> {
    return this.get<any>(`/api/admin/competitors/${clientId}`, { ttl: "warm" });
  }

  async getCompetitiveAlerts(): Promise<any | null> {
    return this.get<any>("/api/admin/competitive-alerts", { ttl: "warm" });
  }

  // ───────────────────────────────────
  // MARKET RESEARCH
  // ───────────────────────────────────

  async getMarketResearch(clientId: string): Promise<any | null> {
    return this.get<any>(`/api/admin/market-research/${clientId}`, { ttl: "warm" });
  }

  async getMarketResults(clientId: string): Promise<any | null> {
    return this.get<any>(`/api/admin/market/results/${clientId}`, { ttl: "warm" });
  }

  // ───────────────────────────────────
  // LP AUDIT
  // ───────────────────────────────────

  async getLpAuditSummary(): Promise<any | null> {
    return this.get<any>("/api/admin/lp-audit/summary", { ttl: "warm" });
  }

  async getLpAuditPages(): Promise<any | null> {
    return this.get<any>("/api/admin/lp-audit/pages", { ttl: "warm" });
  }

  async getLpAuditPipeline(): Promise<any | null> {
    return this.get<any>("/api/admin/lp-audit/pipeline", { ttl: "warm" });
  }

  /** Aggregation: all LP audit data in one call. */
  async getLpAuditAggregate(): Promise<{
    summary: any | null;
    pages: any | null;
    pipeline: any | null;
  }> {
    const [summary, pages, pipeline] = await Promise.all([
      this.getLpAuditSummary(),
      this.getLpAuditPages(),
      this.getLpAuditPipeline(),
    ]);
    return { summary, pages, pipeline };
  }

  // ───────────────────────────────────
  // CLIENT FEEDBACK
  // ───────────────────────────────────

  async getClientFeedback(): Promise<any | null> {
    return this.get<any>("/api/admin/client-feedback", { ttl: "warm" });
  }

  // ───────────────────────────────────
  // CHAT TERMINAL
  // ───────────────────────────────────

  async getChatHistory(): Promise<any | null> {
    return this.get<any>("/api/admin/chat-terminal/history", { ttl: "cold" });
  }

  async sendChatCommand(command: string): Promise<any | null> {
    return this.post<any>("/api/admin/chat-terminal", { command }, "chat-terminal");
  }

  async clearChatHistory(): Promise<any | null> {
    return this.post<any>("/api/admin/chat-terminal/clear", undefined, "chat-terminal");
  }

  // ───────────────────────────────────
  // SYSTEM HEALTH
  // ───────────────────────────────────

  async getHealthScore(): Promise<HealthScoreResponse | null> {
    return this.get<HealthScoreResponse>("/api/admin/health-score", { ttl: "hot" });
  }

  async getHealthSummary(): Promise<HealthSummaryResponse | null> {
    return this.get<HealthSummaryResponse>("/api/admin/health-summary", { ttl: "hot" });
  }

  async getSupervision(): Promise<any | null> {
    return this.get<any>("/api/admin/supervision", { ttl: "warm" });
  }

  /** Aggregation: health score + supervision. */
  async getHealthAggregate(): Promise<{
    score: HealthScoreResponse | null;
    summary: HealthSummaryResponse | null;
    supervision: any | null;
  }> {
    const [score, summary, supervision] = await Promise.all([
      this.getHealthScore(),
      this.getHealthSummary(),
      this.getSupervision(),
    ]);
    return { score, summary, supervision };
  }

  // ───────────────────────────────────
  // RAG
  // ───────────────────────────────────

  async getRagStatus(): Promise<any | null> {
    return this.get<any>("/api/admin/rag/status", { ttl: "warm" });
  }

  // ───────────────────────────────────
  // DRIVE
  // ───────────────────────────────────

  async getClientDriveLinks(clientId: string): Promise<any | null> {
    return this.get<any>(`/api/admin/clients/${clientId}/drive-links`, { ttl: "cold" });
  }

  async getClientFolders(clientId: string): Promise<any | null> {
    return this.get<any>(`/api/admin/clients/${clientId}/folders`, { ttl: "cold" });
  }

  // ───────────────────────────────────
  // CRONS / JOBS
  // ───────────────────────────────────

  async getCronStatus(): Promise<any | null> {
    return this.get<any>("/api/admin/cron/status", { ttl: "hot" });
  }

  async getJobs(): Promise<any | null> {
    return this.get<any>("/api/admin/jobs", { ttl: "warm" });
  }

  // ───────────────────────────────────
  // BRAIN
  // ───────────────────────────────────

  async getBrainStatus(): Promise<any | null> {
    return this.get<any>("/api/admin/brain-status", { ttl: "warm" });
  }

  // ───────────────────────────────────
  // MUTATIONS — approve / reject queue items
  // ───────────────────────────────────

  async approveQueueItem(id: number): Promise<any | null> {
    return this.post<any>(`/api/admin/queues/${id}/approve`, undefined, "queues");
  }

  async rejectQueueItem(id: number): Promise<any | null> {
    return this.post<any>(`/api/admin/queues/${id}/reject`, undefined, "queues");
  }

  async bulkApproveQueue(ids: number[]): Promise<any | null> {
    return this.post<any>("/api/admin/queues/bulk", { ids, action: "approve" }, "queues");
  }

  async bulkRejectQueue(ids: number[]): Promise<any | null> {
    return this.post<any>("/api/admin/queues/bulk", { ids, action: "reject" }, "queues");
  }

  // ───────────────────────────────────
  // WORKER MUTATIONS
  // ───────────────────────────────────

  async runWorker(name: string): Promise<any | null> {
    return this.post<any>("/api/admin/workers/run", { name }, "workers");
  }

  async pauseWorker(name: string): Promise<any | null> {
    return this.post<any>("/api/admin/workers/pause", { name }, "workers");
  }

  async resetWorker(name: string): Promise<any | null> {
    return this.post<any>("/api/admin/workers/reset", { name }, "workers");
  }

  // ───────────────────────────────────
  // CRON MUTATIONS
  // ───────────────────────────────────

  async runCron(name: string): Promise<any | null> {
    return this.post<any>("/api/admin/crons/run", { name }, "cron");
  }

  async toggleCron(name: string, enabled: boolean): Promise<any | null> {
    return this.post<any>("/api/admin/crons/toggle", { job_name: name, enabled }, "cron");
  }

  // ───────────────────────────────────
  // NOTIFICATIONS PREFERENCES
  // ───────────────────────────────────

  async getNotificationPreferences(): Promise<any | null> {
    return this.get<any>("/api/admin/notification/preferences", { ttl: "cold" });
  }

  async saveNotificationPreferences(prefs: any): Promise<any | null> {
    return this.post<any>("/api/admin/notification/preferences", prefs, "notification");
  }
}

export const api = new ApiGateway();
