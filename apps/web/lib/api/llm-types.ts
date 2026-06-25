/**
 * LLM Brain helpers (P0-6).
 * Wraps the new /api/admin/llm/usage endpoint.
 */

export interface LLMSummary {
  total_calls: number;
  success_calls: number;
  error_calls: number;
  total_cost_usd: number;
  total_prompt_tokens: number;
  total_response_tokens: number;
  avg_duration_ms: number;
  last_call_at: string | null;
}

export interface LLMByModel {
  model: string;
  calls: number;
  cost: number;
  avg_ms: number;
}

export interface LLMBySource {
  source: string;
  calls: number;
  cost: number;
}

export interface LLMByDay {
  day: string;
  calls: number;
  cost: number;
}

export interface LLMRecentCall {
  id: string;
  model: string;
  source: string;
  prompt_tokens: number;
  response_tokens: number;
  cost_usd: number;
  duration_ms: number;
  error: string | null;
  requested_at: string;
}

export interface LLMUsageResponse {
  range: string;
  source: string | null;
  summary: LLMSummary;
  byModel: LLMByModel[];
  bySource: LLMBySource[];
  byDay: LLMByDay[];
  recent: LLMRecentCall[];
}
