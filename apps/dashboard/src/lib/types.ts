/**
 * API Types & Interfaces
 * Comprehensive type definitions for BERIKLAN AGENCY OS
 */

// ─── Dashboard Types ─────────────────────────────────────────────────────
export interface DashboardData {
  total_clients?: number;
  active_clients?: number;
  trial_clients?: number;
  paused_clients?: number;
  open_alerts?: number;
  critical_alerts?: number;
  overall_health?: number;
  division_health?: DivisionHealth;
  recent_alerts?: Alert[];
  clients?: Client[];
  queues?: QueueStats;
  workers?: Worker[];
  cronJobs?: any[];
  divisionsAndClients?: Client[];
  generatedAt?: string;
}

export interface DivisionHealth {
  google_ads?: number;
  seo?: number;
  meta_ads?: number;
  analytics?: number;
  outbound?: number;
  briefing?: number;
  ai_learning?: number;
  keyword_miner?: number;
  [key: string]: number | undefined;
}

export interface QueueStats {
  brain?: { count: number; items?: QueueItem[] };
  human?: { count: number; items?: QueueItem[] };
  worker?: { count: number; items?: QueueItem[] };
}

// ─── Client Types ─────────────────────────────────────────────────────
export interface Client {
  id?: string;
  client_id?: string;
  nama?: string;
  domain?: string;
  status?: ClientStatus;
  tier?: ClientTier;
  layanan?: string[];
  services?: string[];
  overall_score?: number;
  kpi?: ClientKPI;
  division_scores?: DivisionScores;
  alert_count?: number;
  pending_count?: number;
  data_freshness?: 'fresh' | 'stale';
  last_sync?: string;
  phase?: string;
  ads_paused?: boolean;
  // Allow additional properties from API
  [key: string]: any;
}

export interface ClientKPI {
  spend30d?: number;
  conversions30d?: number;
  cpa?: number;
  roas?: number;
  clicks30d?: number;
  impressions30d?: number;
  ctr?: number;
  last_snapshot?: string;
}

export interface DivisionScores {
  google_ads?: number;
  seo?: number;
  meta_ads?: number;
  analytics?: number;
  overall?: number;
}

// ─── Alert Types ─────────────────────────────────────────────────────
export interface Alert {
  id?: string;
  message?: string;
  title?: string;
  level?: AlertLevel;
  severity?: string;
  client_name?: string;
  client_id?: string;
  component?: string;
  created_at?: string;
  acknowledged?: boolean;
  status?: string;
  event_type?: string;
  source?: string;
}

// ─── Queue Types ─────────────────────────────────────────────────────
export interface QueueItem {
  id: string;
  client_id?: string;
  client_name?: string;
  action_area?: string;
  recommendation?: string;
  priority?: Priority;
  status?: QueueItemStatus;
  queue_type?: QueueType;
  created_at?: string;
  delegated_worker?: string;
  eta?: string;
}

// ─── Worker Types ─────────────────────────────────────────────────────
export interface Worker {
  id?: string;
  name?: string;
  worker_name?: string;
  status?: WorkerStatus;
  consecutive_failures?: number;
  consecutiveFailures?: number;
  last_run?: string;
  tasks_completed_today?: number;
  redLine?: boolean;
  source?: string;
  isCron?: boolean;
}

// ─── Credential Types ─────────────────────────────────────────────────────
export interface Credential {
  platform?: string;
  status?: CredentialStatus;
  expiry_date?: string;
  last_verified?: string;
}

// ─── Strategy Types ─────────────────────────────────────────────────────
export interface Strategy {
  id?: string;
  client_id?: string;
  client_name?: string;
  type?: string;
  status?: 'draft' | 'approved' | 'implemented';
  recommendations?: string;
  created_at?: string;
}

// ─── Brain Status Types ─────────────────────────────────────────────────────
export interface BrainStatus {
  model?: string;
  uptime?: string;
  cache_hit_rate?: number;
  total_calls_today?: number;
  status?: 'online' | 'offline' | 'degraded';
  memory_usage?: number;
  active_agents?: number;
}

// ─── Sparkline Data Type ────────────────────────────────────────
export interface SparklineData {
  value: number;
  timestamp?: string;
}

// ─── Utility Types ─────────────────────────────────────────────
export type ClientStatus = 'active' | 'pause' | 'trial';
export type ClientTier = 'premium' | 'standard' | 'starter';
export type AlertLevel = 'critical' | 'warning' | 'info' | 'high';
export type Priority = 'high' | 'medium' | 'low' | 'critical';
export type QueueItemStatus = 'pending' | 'approved' | 'rejected' | 'processing' | 'done' | 'failed' | 'queued';
export type QueueType = 'brain' | 'human' | 'worker';
export type WorkerStatus = 'running' | 'idle' | 'failed' | 'stale';
export type CredentialStatus = 'valid' | 'expiring' | 'invalid' | 'not_connected';