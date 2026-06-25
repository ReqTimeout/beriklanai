import fs from "node:fs/promises";
import path from "node:path";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Heart, ArrowRight } from "lucide-react";
import { AdminBadge } from "@/components/admin";

const HEARTBEAT_STATE_PATH = path.resolve(
  process.cwd(),
  "..",
  "memory",
  "self-improving",
  "heartbeat-state.json",
);

interface WorkerRow {
  workerName: string;
  status: string;
  lastRun: string | null;
  lastSuccess: string | null;
  consecutiveFailures: number;
  errorMessage: string | null;
}

interface HeartbeatSnapshot {
  lastRun: string | null;
  status: string;
  consecutiveFailures: number;
  totalRuns: number;
  checksSummary: { ok: number; failed: number } | null;
  source: "worker_status" | "state_file";
}

async function readHeartbeatFromStateFile(): Promise<HeartbeatSnapshot | null> {
  try {
    const raw = await fs.readFile(HEARTBEAT_STATE_PATH, "utf8");
    const data = JSON.parse(raw) as {
      lastRun?: string;
      consecutiveIssues?: number;
      totalRuns?: number;
      checksSummary?: { ok: number; failed: number };
    };
    if (!data?.lastRun) return null;
    const failed = data.consecutiveIssues ?? 0;
    return {
      lastRun: data.lastRun,
      status: failed > 0 ? "warning" : "success",
      consecutiveFailures: failed,
      totalRuns: data.totalRuns ?? 0,
      checksSummary: data.checksSummary ?? null,
      source: "state_file",
    };
  } catch {
    return null;
  }
}

async function readHeartbeatFromWorkerStatus(
  baseUrl: string,
): Promise<HeartbeatSnapshot | null> {
  try {
    const res = await fetch(`${baseUrl}/api/admin/workers/status`, {
      cache: "no-store",
      headers: { cookie: "" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { workers?: WorkerRow[] };
    const row = (data.workers ?? []).find(
      (w) => w.workerName === "heartbeat-self-improving",
    );
    if (!row) return null;
    return {
      lastRun: row.lastSuccess ?? row.lastRun,
      status: row.status,
      consecutiveFailures: row.consecutiveFailures ?? 0,
      totalRuns: 0,
      checksSummary: null,
      source: "worker_status",
    };
  } catch {
    return null;
  }
}

export async function HeartbeatCard() {
  const baseUrl =
    process.env.CHAT_SERVER_URL ||
    process.env.BACKEND_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    "http://localhost:3000";

  const heartbeat =
    (await readHeartbeatFromWorkerStatus(baseUrl)) ??
    (await readHeartbeatFromStateFile());

  if (!heartbeat?.lastRun) return null;

  const lastRun = new Date(heartbeat.lastRun);
  const minutesAgo = Math.max(
    0,
    Math.floor((Date.now() - lastRun.getTime()) / 60000),
  );
  const isHealthy =
    heartbeat.status === "success" &&
    heartbeat.consecutiveFailures === 0;

  const checks = heartbeat.checksSummary;
  const checksLabel = checks
    ? `${checks.ok}/${checks.ok + checks.failed} checks OK`
    : null;

  return (
    <Card
      className={`group relative overflow-hidden ${
        isHealthy
          ? "border-emerald-500/20 bg-gradient-to-br from-emerald-500/5 via-transparent to-transparent"
          : "border-amber-500/30 bg-gradient-to-br from-amber-500/5 via-transparent to-transparent"
      } transition-all duration-200 hover:border-emerald-500/40 hover:shadow-lg hover:shadow-emerald-500/5`}
    >
      <CardHeader className="flex flex-row items-center gap-3 pb-3">
        <div className="p-2 rounded-lg bg-emerald-500/10">
          <Heart className="size-5 text-emerald-500" />
        </div>
        <div className="flex-1 min-w-0">
          <CardTitle className="text-sm">Heartbeat Self-Improving</CardTitle>
          <p className="text-xs text-muted-foreground">
            {checksLabel ?? "System learns every 15 min"}
          </p>
        </div>
        <AdminBadge
          tone={isHealthy ? "emerald" : "amber"}
          label={isHealthy ? "Healthy" : "Warning"}
        />
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-2 mb-3">
          <div className="rounded-lg bg-muted/50 p-2">
            <p className="text-xs text-muted-foreground">Last Check</p>
            <p className="text-lg font-bold tabular-nums">
              {minutesAgo}m ago
            </p>
          </div>
          <div className="rounded-lg bg-muted/50 p-2">
            <p className="text-xs text-muted-foreground">Failures</p>
            <p
              className={`text-lg font-bold tabular-nums ${
                heartbeat.consecutiveFailures > 0
                  ? "text-amber-600"
                  : "text-emerald-600"
              }`}
            >
              {heartbeat.consecutiveFailures}
            </p>
          </div>
        </div>
        <Link
          href="/admin/openclaw"
          className="text-xs text-emerald-700 hover:underline inline-flex items-center gap-1"
        >
          View controller details <ArrowRight className="size-3" />
        </Link>
      </CardContent>
    </Card>
  );
}
