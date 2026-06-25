/**
 * AI Learning & Research helpers (P0-7).
 * Wraps the existing /api/admin/ai-learning/* and /api/admin/ai-research/* endpoints.
 */

export interface AILearningJob {
  client_id: string;
  status: string;
  current_step?: string | null;
  progress?: number | null;
  error?: string | null;
  triggered_by?: string | null;
  result_summary?: string | null;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface AILearningStats {
  total_jobs: number;
  completed: number;
  running: number;
  pending: number;
  failed: number;
  last_job_at: string | null;
}

export interface AILearningStatusResponse {
  jobs: AILearningJob[];
  stats: AILearningStats;
  clientId: string | null;
}

export interface AIResearchJob {
  id: number;
  client_id: string;
  research_type: string;
  summary?: string | null;
  recommendations?: string | null;
  data?: string | null;
  status: string;
  created_at: string;
  updated_at?: string | null;
}

export interface AIResearchStats {
  total: number;
  completed: number;
  running: number;
  pending: number;
  failed: number;
  last_job_at: string | null;
}

export interface AIResearchResponse {
  jobs: AIResearchJob[];
  stats: AIResearchStats;
  clientId?: string;
}
