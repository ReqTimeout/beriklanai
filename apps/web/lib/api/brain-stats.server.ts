/**
 * Server-only helpers that read the `llm_calls` SQLite table directly.
 *
 * Why a server-only file:
 * - `admin.ts` is imported by client components (e.g. ProviderCard uses
 *   `updateBrainConfig` + `testBrain`). Bundling `child_process` into the
 *   client would break the build.
 * - The page that needs these stats already runs as an RSC (page.tsx), so
 *   moving them to a sibling server-only module keeps them out of the
 *   client bundle while preserving the existing import surface.
 */

import "server-only";
import { execFileSync } from "child_process";
import type {
  BrainUsageStats,
  BrainCallLogResponse,
  BrainCallLogEntry,
} from "./types";

const DB_PATH = "/root/.openclaw/workspace/agency.db";

function safeQuery(sql: string): Array<Record<string, unknown>> {
  try {
    const out = execFileSync("sqlite3", ["-json", DB_PATH, sql], {
      encoding: "utf-8",
      timeout: 8000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!out) return [];
    return JSON.parse(out) as Array<Record<string, unknown>>;
  } catch {
    return [];
  }
}

const num = (v: unknown): number => {
  if (v == null) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const mapBucket = (rows: Array<Record<string, unknown>>) =>
  rows.map((r) => {
    const calls = num(r.calls);
    const errors = num(r.errors);
    return {
      label: String(r.label ?? "—"),
      calls,
      tokens_in: num(r.tokens_in),
      tokens_out: num(r.tokens_out),
      cost: num(r.cost),
      avg_ms: num(r.avg_ms),
      error_rate: calls > 0 ? (errors / calls) * 100 : 0,
    };
  });

export async function getBrainUsageStats(): Promise<BrainUsageStats> {
  const totalsRows = safeQuery(
    `SELECT
       SUM(CASE WHEN requested_at >= datetime('now','-1 day') THEN 1 ELSE 0 END) AS calls_24h,
       SUM(CASE WHEN requested_at >= datetime('now','-7 day')  THEN 1 ELSE 0 END) AS calls_7d,
       SUM(CASE WHEN requested_at >= datetime('now','-30 day') THEN 1 ELSE 0 END) AS calls_30d,
       SUM(CASE WHEN requested_at >= datetime('now','-1 day') THEN COALESCE(prompt_tokens,0) ELSE 0 END) AS tokens_in_24h,
       SUM(CASE WHEN requested_at >= datetime('now','-1 day') THEN COALESCE(response_tokens,0) ELSE 0 END) AS tokens_out_24h,
       SUM(CASE WHEN requested_at >= datetime('now','-1 day') THEN COALESCE(cost_usd,0) ELSE 0 END) AS cost_24h,
       SUM(CASE WHEN requested_at >= datetime('now','-1 day') AND COALESCE(error,'')<>'' THEN 1 ELSE 0 END) AS err_24h,
       AVG(CASE WHEN requested_at >= datetime('now','-1 day') THEN duration_ms END) AS avg_ms_24h
     FROM llm_calls`,
  );
  const t = totalsRows[0] ?? {};
  const calls24 = num(t.calls_24h);
  const err24 = num(t.err_24h);

  const byModelRows = safeQuery(
    `SELECT model AS label,
            COUNT(*) AS calls,
            SUM(COALESCE(prompt_tokens,0)) AS tokens_in,
            SUM(COALESCE(response_tokens,0)) AS tokens_out,
            SUM(COALESCE(cost_usd,0)) AS cost,
            AVG(duration_ms) AS avg_ms,
            SUM(CASE WHEN COALESCE(error,'')<>'' THEN 1 ELSE 0 END) AS errors
     FROM llm_calls
     WHERE requested_at >= datetime('now','-7 day')
     GROUP BY model
     ORDER BY calls DESC
     LIMIT 10`,
  );

  const byAgentRows = safeQuery(
    `SELECT COALESCE(source,'—') AS label,
            COUNT(*) AS calls,
            SUM(COALESCE(prompt_tokens,0)) AS tokens_in,
            SUM(COALESCE(response_tokens,0)) AS tokens_out,
            SUM(COALESCE(cost_usd,0)) AS cost,
            AVG(duration_ms) AS avg_ms,
            SUM(CASE WHEN COALESCE(error,'')<>'' THEN 1 ELSE 0 END) AS errors
     FROM llm_calls
     WHERE requested_at >= datetime('now','-7 day')
     GROUP BY source
     ORDER BY calls DESC
     LIMIT 12`,
  );

  // Provider is derived heuristically from model prefix — best-effort,
  // since llm_calls does not store provider explicitly.
  const providerRows = safeQuery(
    `SELECT
       CASE
         WHEN model LIKE 'gemini%' THEN 'gemini'
         WHEN model LIKE 'gpt%' OR model LIKE 'openclaw%' THEN 'openclaw_brain'
         ELSE 'openrouter'
       END AS label,
       COUNT(*) AS calls,
       SUM(COALESCE(cost_usd,0)) AS cost,
       AVG(duration_ms) AS avg_ms,
       SUM(CASE WHEN COALESCE(error,'')<>'' THEN 1 ELSE 0 END) AS errors
     FROM llm_calls
     WHERE requested_at >= datetime('now','-7 day')
     GROUP BY label
     ORDER BY calls DESC`,
  );

  return {
    totals: {
      calls_24h: calls24,
      calls_7d: num(t.calls_7d),
      calls_30d: num(t.calls_30d),
      tokens_in_24h: num(t.tokens_in_24h),
      tokens_out_24h: num(t.tokens_out_24h),
      cost_24h: num(t.cost_24h),
      error_rate_24h: calls24 > 0 ? (err24 / calls24) * 100 : 0,
      avg_latency_ms_24h: num(t.avg_ms_24h),
    },
    byProvider: mapBucket(providerRows),
    byModel: mapBucket(byModelRows),
    byAgent: mapBucket(byAgentRows),
  };
}

export async function getBrainCallLog(
  limit = 100,
): Promise<BrainCallLogResponse> {
  try {
    const out = execFileSync(
      "sqlite3",
      [
        "-json",
        DB_PATH,
        `SELECT id, model, COALESCE(source,'—') AS source,
                COALESCE(prompt_tokens,0) AS tokens_in,
                COALESCE(response_tokens,0) AS tokens_out,
                COALESCE(cost_usd,0) AS cost_usd,
                COALESCE(duration_ms,0) AS duration_ms,
                CASE WHEN COALESCE(error,'')<>'' THEN 'error' ELSE 'ok' END AS status,
                error, requested_at, completed_at,
                CASE
                  WHEN model LIKE 'gemini%' THEN 'gemini'
                  WHEN model LIKE 'gpt%' OR model LIKE 'openclaw%' THEN 'openclaw_brain'
                  ELSE 'openrouter'
                END AS provider
         FROM llm_calls
         ORDER BY requested_at DESC
         LIMIT ${Math.max(1, Math.min(limit, 500))}`,
      ],
      { encoding: "utf-8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    if (!out) return { entries: [], total: 0 };
    const rows = JSON.parse(out) as Array<Record<string, unknown>>;
    const entries: BrainCallLogEntry[] = rows.map((r) => ({
      id: String(r.id ?? ""),
      provider: r.provider as string | undefined,
      model: String(r.model ?? "—"),
      agent: r.source as string | undefined,
      source: r.source as string | undefined,
      tokens_in: Number(r.tokens_in ?? 0),
      tokens_out: Number(r.tokens_out ?? 0),
      cost_usd: Number(r.cost_usd ?? 0),
      latency_ms: Number(r.duration_ms ?? 0),
      duration_ms: Number(r.duration_ms ?? 0),
      status: (r.status as "ok" | "error" | string) ?? "ok",
      error: (r.error as string | null) ?? null,
      requested_at: String(r.requested_at ?? ""),
      completed_at: (r.completed_at as string | null) ?? null,
    }));
    return { entries, total: entries.length };
  } catch {
    return { entries: [], total: 0 };
  }
}