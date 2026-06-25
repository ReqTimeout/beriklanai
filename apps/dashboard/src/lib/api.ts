import { retryFetch } from './retry-fetch';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';
const MAX_RETRIES = 3;
const RETRY_DELAY = 1000;

export function resolveApiBase(): string {
  if (typeof window === 'undefined') return API_BASE;
  const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  if (isLocalHost && API_BASE.includes('5.189.151.218')) {
    return 'http://localhost:3000';
  }
  return API_BASE;
}

export function getAuthHeaders(): HeadersInit {
  if (typeof window === 'undefined') return {};
  const token = localStorage.getItem('auth_token');
  if (token) return { Authorization: `Bearer ${token}` };
  const accessKey = localStorage.getItem('auth_access_key');
  if (accessKey) return { 'X-Admin-Token': accessKey };
  return {};
}

async function fetcher<T>(url: string, options?: RequestInit): Promise<T> {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...getAuthHeaders(),
    ...options?.headers,
  };

  const res = await retryFetch(`${resolveApiBase()}${url}`, {
    ...options,
    headers,
    maxRetries: MAX_RETRIES,
    baseDelay: RETRY_DELAY,
  });

  if (res.status === 401) {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_access_key');
      localStorage.removeItem('auth_user');
      window.location.href = '/login';
    }
    throw new Error('Unauthorized');
  }

  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(error.message || `HTTP ${res.status}`);
  }
  return res.json();
}

// ─── TanStack Query Hooks ──────────────────────────────────────────
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

// ─── Types ────────────────────────────────────────────────────────
export interface DashboardData {
  total_clients?: number;
  active_clients?: number;
  trial_clients?: number;
  paused_clients?: number;
  open_alerts?: number;
  critical_alerts?: number;
  overall_health?: number;
  division_health?: Record<string, number>;
  recent_alerts?: Alert[];
  clients?: Client[];
  queues?: any;
  workers?: any[];
  cronJobs?: any[];
  divisionsAndClients?: any[];
  generatedAt?: string;
}

export interface Client {
  id?: string;
  client_id?: string;
  nama?: string;
  domain?: string;
  status?: 'active' | 'pause' | 'trial';
  tier?: string;
  layanan?: string[];
  services?: string[];
  overall_score?: number;
  kpi?: any;
  division_scores?: any;
  alert_count?: number;
  pending_count?: number;
  data_freshness?: 'fresh' | 'stale';
  last_sync?: string;
  phase?: string;
  ads_paused?: boolean;
}

export interface Alert {
  id?: string;
  message?: string;
  title?: string;
  level?: string;
  severity?: string;
  client_name?: string;
  client_id?: string;
  component?: string;
  created_at?: string;
  acknowledged?: boolean;
  status?: string;
}

export interface QueueStats {
  brain?: { count: number; items?: any[] };
  human?: { count: number; items?: any[] };
  worker?: { count: number; items?: any[] };
}

export interface Worker {
  id?: string;
  name?: string;
  worker_name?: string;
  status?: string;
  consecutive_failures?: number;
  consecutiveFailures?: number;
  last_run?: string;
  tasks_completed_today?: number;
  redLine?: boolean;
}

export interface Credential {
  platform?: string;
  status?: string;
  expiry_date?: string;
  last_verified?: string;
}

export interface Strategy {
  id?: string;
  client_id?: string;
  client_name?: string;
  type?: string;
  status?: string;
  recommendations?: string;
  created_at?: string;
}

export interface BrainStatus {
  model?: string;
  uptime?: string;
  cache_hit_rate?: number;
  total_calls_today?: number;
  status?: string;
}

// ─── Dashboard ─────────────────────────────────────────────────
// GET /api/admin/comprehensive - Main data source
export function useAdminComprehensive() {
  return useQuery<DashboardData>({
    queryKey: ['admin', 'comprehensive'],
    queryFn: () => fetcher<DashboardData>('/api/admin/comprehensive'),
    staleTime: 60 * 1000,
    refetchInterval: 60000,
    retry: 3,
  });
}

export function useComprehensiveData() {
  return useAdminComprehensive();
}

export function useAdminDashboard() {
  return useAdminComprehensive();
}

// ─── Clients ─────────────────────────────────────────────────
export function useAdminClients() {
  return useQuery<Client[]>({
    queryKey: ['admin', 'clients'],
    queryFn: () => fetcher<Client[]>('/api/admin/clients'),
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    retry: 3,
  });
}

export function useClients() {
  return useAdminClients();
}

export function useClient(id: string) {
  return useQuery<Client>({
    queryKey: ['client', id],
    queryFn: () => fetcher<Client>(`/api/admin/clients/${id}`),
    enabled: !!id,
    staleTime: 2 * 60 * 1000,
    retry: 2,
  });
}

// ─── Queues ─────────────────────────────────────────────────
export function useAdminQueues() {
  return useQuery<any>({
    queryKey: ['admin', 'queues'],
    queryFn: () => fetcher<any>('/api/admin/queues'),
    staleTime: 30 * 1000,
    refetchInterval: 30000,
    retry: 3,
  });
}

export function useQueues() {
  return useAdminQueues();
}

export function useQueueStats() {
  return useQuery<any>({
    queryKey: ['admin', 'queues', 'stats'],
    queryFn: () => fetcher<any>('/api/admin/queues/stats'),
    staleTime: 30 * 1000,
    refetchInterval: 30000,
  });
}

export function useApproveQueueItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => fetcher<any>(`/api/admin/queues/approve/${id}`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'queues'] });
    },
  });
}

export function useRejectQueueItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => fetcher<any>(`/api/admin/queues/reject/${id}`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'queues'] });
    },
  });
}

// ─── Workers ─────────────────────────────────────────────────
export function useWorkers() {
  return useQuery<Worker[]>({
    queryKey: ['admin', 'workers'],
    queryFn: () => fetcher<Worker[]>('/api/admin/supervision'),
    staleTime: 30 * 1000,
    refetchInterval: 30000,
    retry: 2,
  });
}

export function useRunWorker() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (workerId: string) => fetcher<any>(`/api/admin/supervision/run/${workerId}`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'workers'] });
    },
  });
}

// ─── Alerts ─────────────────────────────────────────────────
export function useAlerts(limit = 20) {
  return useQuery<Alert[]>({
    queryKey: ['admin', 'alerts', limit],
    queryFn: () => fetcher<Alert[]>(`/api/admin/alerts?limit=${limit}`),
    staleTime: 30 * 1000,
    refetchInterval: 30000,
    select: (data) => Array.isArray(data) ? data : (data as any)?.alerts || [],
  });
}

export function useAlertSuppressions(clientId?: string) {
  return useQuery({
    queryKey: ['admin', 'alert-suppressions', clientId],
    queryFn: () => fetcher<any>(`/api/admin/alert-suppression${clientId ? `?clientId=${clientId}` : ''}`),
  });
}

export function useSuppressAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { client_id?: string; alert_key: string; suppressed_until?: string; reason?: string }) =>
      fetcher<any>('/api/admin/alert-suppression', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'alert-suppressions'] }),
  });
}

export function useRemoveSuppression() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => fetcher<any>(`/api/admin/alert-suppression/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'alert-suppressions'] }),
  });
}

export function useAcknowledgeAlert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      try {
        return await fetcher<any>(`/api/admin/alerts/acknowledge`, { 
          method: 'POST', 
          body: JSON.stringify({ id }) 
        });
      } catch {
        return fetcher<any>(`/api/admin/alerts/${id}/read`, { method: 'POST' });
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'alerts'] }),
  });
}

// ─── Credentials ──────────────────────────────────────────
export function useCredentials() {
  return useQuery<Credential[]>({
    queryKey: ['admin', 'credentials'],
    queryFn: () => fetcher<Credential[]>('/api/admin/credentials'),
    staleTime: 5 * 60 * 1000,
  });
}

export function useCredentialsHealth() {
  return useCredentials();
}

// ─── Brain Status ────────────────────────────────────────────
export function useBrainStatus() {
  return useQuery<BrainStatus>({
    queryKey: ['admin', 'brain', 'status'],
    queryFn: () => fetcher<BrainStatus>('/api/admin/supervision/brain-status'),
    staleTime: 60 * 1000,
    refetchInterval: 60000,
  });
}

// ─── Strategy ─────────────────────────────────────────────
export function useStrategyHistory(clientId?: string) {
  return useQuery<Strategy[]>({
    queryKey: ['admin', 'strategy', 'history', clientId],
    queryFn: () => fetcher<Strategy[]>(
      clientId 
        ? `/api/admin/strategy/history?client_id=${clientId}` 
        : '/api/admin/strategy/history'
    ),
  });
}

export function useStrategyTimeline(clientId?: string) {
  return useQuery({
    queryKey: ['admin', 'strategy', 'timeline', clientId],
    queryFn: () => fetcher<any>(`/api/admin/strategy/timeline${clientId ? `?client_id=${clientId}` : ''}`),
  });
}

export function useStrategyCompare(id1?: number, id2?: number) {
  return useQuery({
    queryKey: ['admin', 'strategy', 'compare', id1, id2],
    queryFn: () => fetcher<any>(`/api/admin/strategy/compare?id1=${id1}&id2=${id2}`),
    enabled: !!id1 && !!id2,
  });
}

export function useGenerateStrategy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (clientId: string) => fetcher<any>('/api/admin/action/strategy', { 
      method: 'POST', 
      body: JSON.stringify({ client_id: clientId }) 
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'strategy'] }),
  });
}

export function useRecalculateScores() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => fetcher<any>('/api/admin/action/score', { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'comprehensive'] });
      qc.invalidateQueries({ queryKey: ['admin', 'clients'] });
    },
  });
}

// ─── Terminal ─────────────────────────────────────────────
export function useTerminalExecute() {
  return useMutation({
    mutationFn: (command: string) => fetcher<any>('/api/admin/terminal/execute', { 
      method: 'POST', 
      body: JSON.stringify({ command }) 
    }),
  });
}

// Alias for backward compatibility
export const useExecuteTerminal = useTerminalExecute;

export function useTerminalHistory() {
  return useQuery({
    queryKey: ['admin', 'terminal', 'history'],
    queryFn: () => fetcher<any>('/api/admin/terminal/history'),
  });
}

export function useClearTerminal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => fetcher<any>('/api/admin/terminal/clear', { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'terminal'] }),
  });
}

// ─── Cron Actions ───────────────────────────────────────────
export function useRunCrons() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => fetcher<any>('/api/admin/cron/execute', { 
      method: 'POST', 
      body: JSON.stringify({ action: 'run-all' }) 
    }),
    onSuccess: () => qc.invalidateQueries(),
  });
}

// ─── Logs ───────────────────────────────────────────────
export function useLogs(type?: string, severity?: string, limit = 50) {
  return useQuery({
    queryKey: ['admin', 'logs', type, severity, limit],
    queryFn: () => {
      const params = new URLSearchParams();
      if (type) params.set('type', type);
      if (severity) params.set('severity', severity);
      params.set('limit', String(limit));
      return fetcher<any>(`/api/admin/logs?${params.toString()}`);
    },
    staleTime: 60 * 1000,
    refetchInterval: 60000,
    select: (data) => Array.isArray(data) ? data : (data as any)?.logs || [],
  });
}

// ─── Market Research ─────────────────────────────────────
export function useMarketResearch(clientId: string) {
  return useQuery({
    queryKey: ['admin', 'market', clientId],
    queryFn: () => fetcher<any>(`/api/admin/market-research/${clientId}`),
    enabled: !!clientId,
  });
}

// ─── AI Learning ────────────────────────────────────────
export function useAILearningStatus() {
  return useQuery({
    queryKey: ['admin', 'ai-learning', 'status'],
    queryFn: () => fetcher<any>('/api/admin/ai-learning/status'),
    staleTime: 60 * 1000,
    refetchInterval: 60000,
  });
}

// ─── Keyword Miner ───────────────────────────────────────
export function useKeywordMiner(clientId: string) {
  return useQuery({
    queryKey: ['keyword-miner', clientId],
    queryFn: () => fetcher<any>(`/api/admin/keyword-miner?client_id=${clientId}`),
    enabled: !!clientId,
  });
}

export function useKeywordMinerSummary() {
  return useQuery({
    queryKey: ['keyword-miner', 'summary'],
    queryFn: () => fetcher<any>('/api/admin/keyword-miner'),
  });
}

export function useRunKeywordMiner() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (clientId: string) => fetcher<any>('/api/admin/keyword-miner/mine', { 
      method: 'POST', 
      body: JSON.stringify({ clientId }) 
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['keyword-miner'] }),
  });
}

// ─── LP Audit ────────────────────────────────────────────
export function useLpAuditSummary() {
  return useQuery({
    queryKey: ['admin', 'lp-audit', 'summary'],
    queryFn: () => fetcher<any>('/api/admin/lp-audit/summary'),
  });
}

export function useLpAuditRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: any) => fetcher<any>('/api/admin/lp-audit/run', { 
      method: 'POST', 
      body: JSON.stringify(payload) 
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'lp-audit'] }),
  });
}

// ─── Outbound ───────────────────────────────────────────
export function useProspects(clientId?: string) {
  return useQuery({
    queryKey: ['outbound', 'prospects', clientId],
    queryFn: () => fetcher<any[]>(
      clientId 
        ? `/api/admin/outbound/prospects?client_id=${clientId}` 
        : '/api/admin/outbound/prospects'
    ),
  });
}

// ─── Learning Patterns ────────────────────────────────────
export function useLearningPatterns() {
  return useQuery({
    queryKey: ['learning', 'patterns'],
    queryFn: () => fetcher<any[]>('/api/admin/learning/patterns'),
  });
}

export function useLearningMonthly() {
  return useQuery({
    queryKey: ['learning', 'monthly'],
    queryFn: () => fetcher<any>('/api/admin/learning/monthly'),
  });
}

// ─── Client Portal ─────────────────────────────────────
// Note: These are used by the client-facing portal, not admin
export function useClientDashboard(_clientId: string) {
  return useQuery({
    queryKey: ['client', 'dashboard'],
    queryFn: () => fetcher<any>('/api/client/dashboard'),
  });
}

export function useClientWeekly(_clientId: string) {
  return useQuery({
    queryKey: ['client', 'weekly'],
    queryFn: () => fetcher<any>('/api/client/weekly'),
  });
}

export function useClientAdsSummary(_clientId: string) {
  return useQuery({
    queryKey: ['client', 'ads-summary'],
    queryFn: () => fetcher<any>('/api/client/dashboard'),
    select: (d: any) => d?.data?.topCampaigns,
  });
}

export function useClientSeoSummary(_clientId: string) {
  return useQuery({
    queryKey: ['client', 'seo-summary'],
    queryFn: () => fetcher<any>('/api/client/dashboard'),
    select: (d: any) => ({
      seoHighlights: d?.data?.seoHighlights,
      divisionScores: d?.data?.divisionScores,
    }),
  });
}

export function useClientDiagnosis(_clientId: string) {
  return useQuery({
    queryKey: ['client', 'diagnosis'],
    queryFn: () => fetcher<any>('/api/client/diagnosis'),
  });
}